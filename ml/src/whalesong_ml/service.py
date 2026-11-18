"""HTTP wrapper around the existing WAV analysis pipeline."""

from contextlib import asynccontextmanager
import asyncio
import json
import logging
from pathlib import Path
import tempfile
import threading

import anyio
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.openapi.utils import get_openapi
from fastapi.responses import FileResponse, JSONResponse
import soundfile as sf

from .artifacts import ROOT, manifest
from .continuous import InferenceFailure, run_inference
from .detections import LABELS, detect, load_json, settings
from .model import WhaleModel
from .windows import WindowReader

log = logging.getLogger(__name__)
PRIMARY = ("Oo", "Bm")


async def run_worker(function, *args):
    # Cancellation must wait for the thread before its caller closes files.
    cancelled = False
    with anyio.CancelScope(shield=True):
        worker = asyncio.create_task(anyio.to_thread.run_sync(function, *args))
        while True:
            try:
                result = await asyncio.shield(worker)
                break
            except asyncio.CancelledError:
                cancelled = True
                if worker.cancelled():
                    raise
            except Exception:
                if cancelled:
                    raise asyncio.CancelledError from None
                raise
    if cancelled:
        raise asyncio.CancelledError
    return result


def response_schemas():
    names = {"analysis-v1.schema.json": "AnalysisV1", "prediction-v1.schema.json": "PredictionV1",
             "detection-v1.schema.json": "DetectionV1"}

    def relocate(value, name):
        if isinstance(value, list):
            return [relocate(item, name) for item in value]
        if not isinstance(value, dict):
            return value
        result = {key: relocate(item, name) for key, item in value.items()}
        if "$ref" in result:
            file, fragment = result["$ref"].split("#", 1)
            result["$ref"] = f"#/components/schemas/{names[file] if file else name}{fragment}"
        return result

    return {name: relocate(load_json((ROOT / "schemas" / file).read_text()), name)
            for file, name in names.items()}


class AnalysisResponse(FileResponse):
    def __init__(self, path, cleanup):
        super().__init__(path, media_type="application/json")
        self.cleanup = cleanup

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.cleanup()  # Also runs if the client disconnects during delivery.


def analyze(model, directory, recording_id, channel, downmix, thresholds, max_seconds):
    wav = directory / "upload.wav"
    try:
        with WindowReader(wav, channel=channel, downmix=downmix) as reader:
            if reader.total_frames / reader.source_rate > max_seconds:
                raise HTTPException(413, "Recording exceeds the duration limit")
            if reader.source_channels > 32 or reader.source_rate > 384000:
                raise HTTPException(413, "Maximum audio format is 32 channels at 384 kHz")
    except (ValueError, sf.LibsndfileError) as exc:
        raise HTTPException(422, str(exc)) from exc

    run = run_inference(model, WindowReader(wav, channel=channel, downmix=downmix,
                                          recording_id=recording_id), directory / "predictions")
    detection = detect(directory / "predictions", directory / "detections", thresholds=thresholds)
    header = {
        "schema_version": "1.0", "status": "complete", "complete": True,
        "recording_id": recording_id, "primary_class_ids": list(PRIMARY),
        "class_labels": LABELS, "score_semantics": "uncalibrated sigmoid scores",
        "boundary_kind": "window_derived", "event_order": "finalization",
        "prediction_run": run, "detection_run": detection,
    }
    # Copy JSONL rows into JSON arrays without holding the recording's results in RAM.
    result = directory / "response.json"
    with result.open("x", encoding="utf-8") as out:
        out.write(json.dumps(header, allow_nan=False)[:-1])
        for key, source, primary_only in (
            ("detections", directory / "detections/events.jsonl", True),
            ("other_detections", directory / "detections/events.jsonl", False),
            ("predictions", directory / "predictions/predictions.jsonl", None),
        ):
            out.write(',"' + key + '":[')
            first = True
            with source.open(encoding="utf-8") as rows:
                for line in rows:
                    if primary_only is not None:
                        event = json.loads(line)
                        if (event["class_id"] in PRIMARY) != primary_only:
                            continue
                    if not first:
                        out.write(",")
                    out.write(line.strip())
                    first = False
            out.write("]")
        out.write("}")
    return result


def create_app(*, model_factory=WhaleModel, work_dir=None,
               max_upload_bytes=256 * 1024 * 1024, max_seconds=1800):
    if max_upload_bytes <= 0 or max_seconds <= 0:
        raise ValueError("Service limits must be positive")
    work_dir = Path(work_dir) if work_dir else ROOT / ".cache/service"
    busy = threading.Lock()

    @asynccontextmanager
    async def lifespan(app):
        work_dir.mkdir(parents=True, exist_ok=True)
        app.state.model = await anyio.to_thread.run_sync(model_factory)
        try:
            yield
        finally:
            app.state.model = None

    app = FastAPI(title="Whalesong inference", version="1.0", lifespan=lifespan)

    def openapi():
        if app.openapi_schema is None:
            spec = get_openapi(title=app.title, version=app.version, routes=app.routes)
            spec.setdefault("components", {}).setdefault("schemas", {}).update(response_schemas())
            app.openapi_schema = spec
        return app.openapi_schema

    app.openapi = openapi

    def error(status, code, message, coverage=None):
        return JSONResponse(status_code=status, content={
            "schema_version": "1.0", "status": "failed", "complete": False,
            "error": {"code": code, "message": message}, "coverage": coverage,
        })

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        return error(exc.status_code, "request_rejected", str(exc.detail))

    @app.exception_handler(RequestValidationError)
    async def invalid_parameters(request, exc):
        return error(422, "invalid_parameters", "Invalid query parameters; see /docs")

    @app.get("/health")
    async def health():
        ready = getattr(app.state, "model", None) is not None
        return JSONResponse(status_code=200 if ready else 503, content={
            "status": "ready" if ready else "not_ready", "busy": busy.locked(),
            "model_handle": manifest("model-contract.json")["model_handle"],
            "limits": {"upload_bytes": max_upload_bytes, "duration_seconds": max_seconds},
        })

    responses = {code: {"description": description, "content": {"application/json": {"schema": {
        "allOf": [{"$ref": "#/components/schemas/AnalysisV1"},
                  {"properties": {"status": {"const": "complete" if code == 200 else "failed"}}}]
    }}}} for code, description in {
        200: "Completed analysis, including results with no candidates", 413: "Upload or audio limit exceeded",
        415: "Unsupported content type", 422: "Invalid query parameters or WAV audio",
        500: "Analysis failed; partial coverage may be available", 503: "Another analysis is active",
    }.items()}

    @app.post("/v1/analyze", responses=responses, openapi_extra={"requestBody": {
        "required": True, "content": {media: {"schema": {"type": "string", "format": "binary"}}
                                      for media in ("audio/wav", "audio/x-wav", "application/octet-stream")}
    }})
    async def upload(request: Request, recording_id: str = Query("recording", min_length=1, max_length=200),
                     channel: int | None = Query(None, ge=0), downmix: str | None = Query(None, pattern="^mean$"),
                     thresholds: str = Query("{}", description="JSON object of class-specific provisional thresholds")):
        if request.headers.get("content-type", "").split(";")[0].lower() not in {
            "audio/wav", "audio/x-wav", "application/octet-stream"
        }:
            raise HTTPException(415, "Send raw WAV bytes with Content-Type: audio/wav")
        try:
            chosen, _ = settings(load_json(thresholds))
            if channel is not None and downmix is not None:
                raise ValueError("Select a channel or downmix, not both")
        except (ValueError, TypeError) as exc:
            raise HTTPException(422, str(exc)) from exc
        if not busy.acquire(blocking=False):
            raise HTTPException(503, "Service is busy; retry after the current request finishes")
        temporary = None
        handed_off = False

        def cleanup():
            try:
                if temporary is not None:
                    temporary.cleanup()
            finally:
                busy.release()

        try:
            temporary = tempfile.TemporaryDirectory(prefix="analysis-", dir=work_dir)
            directory = Path(temporary.name)
            total = 0
            with (directory / "upload.wav").open("xb") as stream:
                async for chunk in request.stream():
                    total += len(chunk)
                    if total > max_upload_bytes:
                        raise HTTPException(413, "Upload exceeds the byte limit")
                    await run_worker(stream.write, chunk)
            if not total:
                raise HTTPException(422, "WAV upload is empty")
            result = await run_worker(
                analyze, app.state.model, directory, recording_id, channel, downmix, chosen, max_seconds)
            response = AnalysisResponse(result, cleanup)
            handed_off = True
            return response
        except InferenceFailure as exc:
            run = exc.summary
            cause = exc.__cause__
            if run["error"]["stage"] == "preparation" and (
                isinstance(cause, sf.LibsndfileError) or
                isinstance(cause, ValueError) and str(cause).startswith(
                    ("WAV contains nonfinite samples near source frame ", "Unexpected short WAV read at source frame "))
            ):
                return error(422, "invalid_audio", "WAV contains invalid samples or incomplete audio data")
            log.exception("WAV inference failed")
            return error(500, "inference_failed", "Analysis failed; missing predictions are not negative detections", {
                "prepared_audio": run["prepared_audio"], "inference": run["inference"],
                "publication": run["publication"],
            })
        except HTTPException:
            raise
        except Exception:
            log.exception("WAV analysis failed")
            return error(500, "analysis_failed", "Analysis could not be completed")
        finally:
            if not handed_off:
                cleanup()

    return app


app = create_app()
