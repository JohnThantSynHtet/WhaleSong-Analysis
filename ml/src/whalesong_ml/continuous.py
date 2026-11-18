"""Batched continuous inference with versioned JSONL output."""

import json
from pathlib import Path
import platform
import time

import numpy as np

from .artifacts import manifest, sha256

SCHEMA_VERSION = "1.0"


def encode(value):
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":")) + "\n"


def save_summary(directory, summary):
    temporary = directory / "run.json.tmp"
    temporary.write_text(encode(summary), encoding="utf-8")
    temporary.replace(directory / "run.json")


def write_prediction(stream, prediction):
    line = encode(prediction)
    if stream.write(line) != len(line):
        raise OSError("Incomplete prediction row write")
    stream.flush()  # Count the row only after flush succeeds.


class InferenceFailure(RuntimeError):
    def __init__(self, summary):
        self.summary = summary
        detail = f"Continuous inference failed during {summary['error']['stage']}: {summary['error']['message']}"
        if summary["error"].get("report_error"):
            detail += f"; failure summary could not be persisted: {summary['error']['report_error']}"
        super().__init__(detail)


def validate_result(result, batch_count, class_count):
    for key in ("scores", "logits"):
        value = np.asarray(result[key])
        if (value.shape != (batch_count, class_count) or not np.issubdtype(value.dtype, np.floating)
                or not np.isfinite(value).all()):
            raise ValueError(f"Invalid {key} output: expected finite [{batch_count}, {class_count}]")
    if np.any(result["scores"] < 0) or np.any(result["scores"] > 1):
        raise ValueError("Scores outside [0, 1]")


def run_inference(model, reader, output_directory, *, batch_size=8):
    """Process a fresh reader and keep partial results if anything fails.

    Reuse the loaded model. Each batch calls predict once; no extra sigmoid.
    The output directory must be new. Failed runs aren't resumed automatically.
    """
    if isinstance(batch_size, bool) or not isinstance(batch_size, int) or batch_size <= 0:
        raise ValueError("batch_size must be a positive integer")
    contract = manifest("model-contract.json")
    if (list(model.labels) != contract["class_names"] or model.sample_rate != 24000
            or model.context_samples != 120000):
        raise ValueError("Model contract differs from verified contract")
    if reader._entered:
        raise ValueError("Pass a fresh, unopened WindowReader")
    if reader.provenance.get("split") in {"validation", "test"}:
        raise ValueError("Manifest inference is development-only")
    directory = Path(output_directory)
    summary = {
        "schema_version": SCHEMA_VERSION, "record_type": "run", "status": "running",
        "recording_id": reader.recording_id, "source_sha256": sha256(reader.path),
        "model": {"handle": contract["model_handle"], "artifact_sha256": contract["artifact_sha256"],
                  "class_ids": list(model.labels), "metadata": model.metadata()},
        "runtime": {"python": platform.python_version(), "numpy": np.__version__},
        "parameters": {"batch_size": batch_size, "hop_samples": reader.hop,
                       "read_block_frames": reader.block_frames},
        "expected_windows": None, "prepared_audio": reader.coverage(),
        "inference": {"windows_succeeded": 0, "source_start_frame": 0, "source_end_frame": 0,
                      "audio_seconds": 0.0, "complete": False},
        "publication": {"rows_written": 0, "complete": False, "file": "predictions.jsonl.part",
                        "source_end_frame": 0},
        "timing_seconds": {"preparation": 0.0, "inference": 0.0, "output": 0.0, "total": 0.0},
        "error": None,
    }
    directory.mkdir(parents=True, exist_ok=False)
    started = time.perf_counter()
    stage = "output"
    batch = []
    try:
        save_summary(directory, summary)
        with (directory / "predictions.jsonl.part").open("x", encoding="utf-8", newline="\n") as stream:
            stage = "preparation"
            with reader:
                remaining = max(0, reader.total_frames - 5 * reader.source_rate)
                denominator = reader.hop * reader.source_rate
                summary["expected_windows"] = 1 + (remaining * 24000 + denominator - 1) // denominator
                while True:
                    batch = []
                    stage = "preparation"
                    tick = time.perf_counter()
                    try:
                        for _ in range(batch_size):
                            try:
                                batch.append(next(reader))
                            except StopIteration:
                                break
                    finally:
                        summary["timing_seconds"]["preparation"] += time.perf_counter() - tick
                        summary["prepared_audio"] = reader.coverage()
                    if not batch:
                        break
                    stage = "inference"
                    tick = time.perf_counter()
                    try:
                        result = model.predict(np.stack([window.samples for window in batch]))
                        validate_result(result, len(batch), len(model.labels))
                    finally:
                        summary["timing_seconds"]["inference"] += time.perf_counter() - tick
                    inference = summary["inference"]
                    inference["windows_succeeded"] += len(batch)
                    inference["source_end_frame"] = batch[-1].metadata["source_end_frame"]
                    inference["audio_seconds"] = inference["source_end_frame"] / reader.source_rate
                    inference["complete"] = reader.complete and inference["windows_succeeded"] == summary["expected_windows"]
                    stage = "output"
                    tick = time.perf_counter()
                    try:
                        for i, window in enumerate(batch):
                            prediction = {
                                "schema_version": SCHEMA_VERSION, "record_type": "prediction",
                                "recording_id": reader.recording_id,
                                "window_index": window.metadata["window_index"],
                                "audio": window.metadata,
                                "classes": [{"class_id": label, "score": float(result["scores"][i, j]),
                                             "logit": float(result["logits"][i, j])}
                                            for j, label in enumerate(model.labels)],
                            }
                            write_prediction(stream, prediction)
                            summary["publication"]["rows_written"] += 1
                            summary["publication"]["source_end_frame"] = window.metadata["source_end_frame"]
                    finally:
                        summary["timing_seconds"]["output"] += time.perf_counter() - tick
        stage = "publication"
        if not summary["inference"]["complete"] or summary["publication"]["rows_written"] != summary["expected_windows"]:
            raise RuntimeError("Cannot publish an incomplete prediction sequence")
        (directory / "predictions.jsonl.part").rename(directory / "predictions.jsonl")
        summary["publication"].update(file="predictions.jsonl", complete=True)
        summary["status"] = "complete"
        summary["timing_seconds"]["total"] = time.perf_counter() - started
        save_summary(directory, summary)  # Completion marker is published last.
        return summary
    except BaseException as exc:
        reader.close()
        summary["status"] = "interrupted" if isinstance(exc, (KeyboardInterrupt, SystemExit)) else "failed"
        summary["prepared_audio"] = reader.coverage()
        summary["timing_seconds"]["total"] = time.perf_counter() - started
        summary["error"] = {"stage": stage, "type": type(exc).__name__, "message": str(exc),
                            "batch_window_indices": [w.metadata["window_index"] for w in batch]}
        try:
            save_summary(directory, summary)
        except Exception as report_error:
            summary["error"]["report_error"] = str(report_error)
            exc.add_note(f"Could not persist failure summary: {report_error}; output is not a completed run")
        if isinstance(exc, (KeyboardInterrupt, SystemExit)):
            raise
        raise InferenceFailure(summary) from exc
