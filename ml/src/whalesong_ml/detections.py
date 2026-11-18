"""Group saved window scores into candidate events for human review."""

from decimal import Decimal, InvalidOperation
import hashlib
import json
import math
from pathlib import Path
import re

from jsonschema import Draft202012Validator

from .artifacts import ROOT, manifest, sha256
from .continuous import encode, save_summary, write_prediction

LABELS = {
    "Oo": "Orca", "Mn": "Humpback whale", "Eg": "North Atlantic right whale",
    "Be": "Bryde's whale", "Upcall": "North Pacific right whale upcall",
    "Bp": "Fin whale", "Call": "Orca-associated call",
    "Gunshot": "North Pacific right whale gunshot",
    "Echolocation": "Orca-associated echolocation", "Bm": "Blue whale",
    "Whistle": "Orca-associated whistle", "Ba": "Minke whale",
}


def settings(overrides=None, gap_seconds=0):
    thresholds = dict.fromkeys(LABELS, 0.5)  # Development defaults, not tuned cutoffs.
    if overrides is not None:
        if not isinstance(overrides, dict) or overrides.keys() - thresholds.keys():
            raise ValueError("Thresholds must map known class IDs to scores")
        thresholds.update(overrides)
    for score in thresholds.values():
        if isinstance(score, bool) or not isinstance(score, (int, float)) or not math.isfinite(score) or not 0 <= score <= 1:
            raise ValueError("Thresholds must be finite numbers in [0, 1]")
    try:
        gap = Decimal(str(gap_seconds)) * 24000
        if not gap.is_finite() or gap < 0 or gap != gap.to_integral_value():
            raise ValueError
    except (InvalidOperation, ValueError):
        raise ValueError("Gap must be nonnegative and an exact number of 24 kHz samples") from None
    return thresholds, int(gap)


def reject_constant(value):
    raise ValueError(f"Nonfinite JSON number: {value}")


def load_json(text):
    return json.loads(text, parse_constant=reject_constant)


def prediction_validator():
    schema = load_json((ROOT / "schemas/prediction-v1.schema.json").read_text())
    return Draft202012Validator(schema)


def check_run(run, allow_partial):
    prediction_validator().validate(run)
    if run["record_type"] != "run":
        raise ValueError("Expected a prediction run summary")
    if run["status"] != "complete" and not (allow_partial and run["status"] in {"failed", "interrupted"}):
        raise ValueError("Use a complete run, or --allow-partial for a stopped failed/interrupted run")
    contract = manifest("model-contract.json")
    if not re.fullmatch(r"[a-f0-9]{64}", run["source_sha256"]):
        raise ValueError("Invalid source SHA-256")
    if (run["model"]["handle"] != contract["model_handle"] or
            run["model"]["artifact_sha256"] != contract["artifact_sha256"] or
            run["model"]["class_ids"] != list(LABELS)):
        raise ValueError("Prediction model differs from the verified contract")
    prepared, inferred, published = run["prepared_audio"], run["inference"], run["publication"]
    hop = run["parameters"].get("hop_samples")
    if isinstance(hop, bool) or not isinstance(hop, int) or not 0 < hop <= 120000:
        raise ValueError("Invalid prediction hop")
    count, succeeded, ready = published["rows_written"], inferred["windows_succeeded"], prepared["windows_prepared"]
    expected = run["expected_windows"]
    if not 0 <= count <= succeeded <= ready or (expected is not None and ready > expected):
        raise ValueError("Inconsistent window counts")
    if prepared["recording_id"] != run["recording_id"]:
        raise ValueError("Inconsistent recording identity")
    rate, total = prepared["source_sample_rate"], prepared["total_source_frames"]
    if ready:
        if rate is None or total is None or total <= 0 or hop * rate < 24000:
            raise ValueError("Missing or invalid source coverage")
        scheduled = 1 + (max(0, total - 5 * rate) * 24000 + hop * rate - 1) // (hop * rate)
        if expected != scheduled:
            raise ValueError("Expected window count differs from source coverage")
    if (prepared["complete"] != bool(expected and ready == expected) or
            inferred["complete"] != bool(expected and succeeded == expected)):
        raise ValueError("Completion flags disagree with window counts")
    for windows, end in ((count, published["source_end_frame"]),
                         (succeeded, inferred["source_end_frame"]), (ready, prepared["source_end_frame"])):
        expected_end = min((windows - 1) * hop * rate // 24000 + 5 * rate, total) if windows else 0
        if end != expected_end:
            raise ValueError("Coverage does not match successful window counts")
    if not math.isclose(inferred["audio_seconds"], inferred["source_end_frame"] / rate if rate else 0, abs_tol=1e-9, rel_tol=0):
        raise ValueError("Inconsistent inference duration")
    if not math.isclose(prepared["prepared_seconds"], prepared["source_end_frame"] / rate if rate else 0, abs_tol=1e-9, rel_tol=0):
        raise ValueError("Inconsistent prepared duration")
    if run["status"] == "complete":
        if (not expected or count != expected or not all((prepared["complete"], inferred["complete"], published["complete"]))
                or published["file"] != "predictions.jsonl" or run["error"] is not None):
            raise ValueError("Prediction run is not fully complete")


def read_rows(path, run, progress):
    validator = prediction_validator()
    rate = run["prepared_audio"]["source_sample_rate"]
    total = run["prepared_audio"]["total_source_frames"]
    hop = run["parameters"]["hop_samples"]
    channel = None
    with path.open(encoding="utf-8") as stream:
        for index in range(run["publication"]["rows_written"]):
            row = load_json(stream.readline())
            validator.validate(row)
            if row["record_type"] != "prediction":
                raise ValueError("Expected a prediction row")
            audio = row["audio"]
            if (row["recording_id"] != run["recording_id"] or audio["recording_id"] != run["recording_id"]
                    or row["window_index"] != index or audio["window_index"] != index):
                raise ValueError("Missing, reordered, or inconsistent prediction row")
            if audio.get("split") in {"validation", "test"}:
                raise ValueError("Detection development must not use held-out predictions")
            if audio.get("sha256", run["source_sha256"]) != run["source_sha256"]:
                raise ValueError("Source hash differs between prediction and run")
            selection = (audio["channel_policy"], audio["selected_channel"], audio["source_channels"])
            if ((selection[0] == "mean" and selection[1] is not None) or
                    (selection[0] == "select" and (selection[1] is None or selection[1] >= selection[2]))):
                raise ValueError("Invalid channel selection")
            if channel is not None and channel != selection:
                raise ValueError("Channel selection changes within a run")
            channel = selection
            start = index * hop * rate // 24000
            end = min(start + 5 * rate, total)
            valid = min(120000, ((end - start) * 24000 + rate - 1) // rate)
            exact = {"source_start_frame": start, "source_end_frame": end, "source_frames": end - start,
                     "source_sample_rate": rate, "grid_start_sample": index * hop,
                     "valid_samples": valid, "padded_samples": 120000 - valid}
            times = {"start_seconds": start / rate, "audio_end_seconds": end / rate,
                     "window_end_seconds": start / rate + 5, "nominal_start_seconds": index * hop / 24000}
            if any(audio[key] != value for key, value in exact.items()) or any(
                    not math.isclose(audio[key], value, abs_tol=1e-9, rel_tol=0) for key, value in times.items()):
                raise ValueError("Prediction timestamps or padding differ from source frames")
            if any(not math.isfinite(item[key]) for item in row["classes"] for key in ("score", "logit")):
                raise ValueError("Nonfinite model output")
            progress.update(rows_read=index + 1, source_end_frame=end)
            yield row
        # A failed flush can leave a complete-looking extra row. Don't use it.
        if run["status"] == "complete" and any(line.strip() for line in stream):
            raise ValueError("Extra rows after the completed prediction sequence")


def finish_event(event, run, truncated):
    event["potentially_truncated"] = truncated
    identity = [run["source_sha256"], event["recording_id"], event["channel_policy"],
                event["selected_channel"], event["class_id"], event["first_window"], event["last_window"],
                event["source_start_frame"], event["source_end_frame"], run["parameters"]["hop_samples"]]
    event["event_id"] = hashlib.sha256(encode(identity).encode()).hexdigest()
    return event


def group_events(rows, run, thresholds, gap_samples):
    active = {}
    hop = run["parameters"]["hop_samples"]
    model = {key: run["model"][key] for key in ("handle", "artifact_sha256")}
    for row in rows:
        index, audio = row["window_index"], row["audio"]
        for item in row["classes"]:
            label, score = item["class_id"], item["score"]
            event = active.get(label)
            if event and (index - event["last_window"] - 1) * hop > gap_samples:
                yield finish_event(active.pop(label), run, False)
                event = None
            if score < thresholds[label]:
                if event and (index - event["last_window"]) * hop > gap_samples:
                    yield finish_event(active.pop(label), run, False)
                continue
            if event is None:
                event = {"schema_version": "1.0", "record_type": "event", "status": "candidate",
                         "recording_id": row["recording_id"], "class_id": label, "class_label": LABELS[label],
                         "source_start_frame": audio["source_start_frame"], "source_sample_rate": audio["source_sample_rate"],
                         "start_seconds": audio["start_seconds"], "first_window": index,
                         "supporting_windows": 0, "max_score": score, "threshold": thresholds[label],
                         "channel_policy": audio["channel_policy"], "selected_channel": audio["selected_channel"],
                         "model": model, "boundary_kind": "window_derived",
                         "input_complete": run["status"] == "complete"}
                active[label] = event
            event.update(last_window=index, source_end_frame=audio["source_end_frame"],
                         end_seconds=audio["audio_end_seconds"], max_score=max(event["max_score"], score),
                         supporting_windows=event["supporting_windows"] + 1)
    for label in LABELS:
        if label in active:
            yield finish_event(active[label], run, run["status"] != "complete")


def detect(input_directory, output_directory, *, thresholds=None, gap_seconds=0, allow_partial=False):
    thresholds, gap = settings(thresholds, gap_seconds)
    source, output = Path(input_directory), Path(output_directory)
    run_path = source / "run.json"
    run_bytes = run_path.read_bytes()
    run = load_json(run_bytes)
    check_run(run, allow_partial)
    prediction_path = source / run["publication"]["file"]
    input_hash = sha256(prediction_path)
    summary = {"schema_version": "1.0", "record_type": "detection_run", "status": "running",
               "complete": False, "input_complete": run["status"] == "complete",
               "recording_id": run["recording_id"], "source_sha256": run["source_sha256"],
               "input": {"run_sha256": hashlib.sha256(run_bytes).hexdigest(), "predictions_sha256": input_hash,
                         "status": run["status"], "acknowledged_rows": run["publication"]["rows_written"]},
               "model": run["model"], "parameters": {"thresholds": thresholds, "gap_samples": gap,
                   "gap_sample_rate": 24000, "thresholds_provisional": True},
               "coverage": {"rows_read": 0, "source_end_frame": 0,
                            "source_sample_rate": run["prepared_audio"]["source_sample_rate"]},
               "publication": {"events_written": 0, "file": "events.jsonl.part"},
               "class_counts": dict.fromkeys(LABELS, 0), "order": "finalization", "error": None}
    output.mkdir(parents=True, exist_ok=False)
    try:
        save_summary(output, summary)
        with (output / "events.jsonl.part").open("x", encoding="utf-8", newline="\n") as stream:
            rows = read_rows(prediction_path, run, summary["coverage"])
            try:
                for event in group_events(rows, run, thresholds, gap):
                    write_prediction(stream, event)
                    summary["publication"]["events_written"] += 1
                    summary["class_counts"][event["class_id"]] += 1
            finally:
                rows.close()
        if run_path.read_bytes() != run_bytes or sha256(prediction_path) != input_hash:
            raise ValueError("Input changed during detection")
        (output / "events.jsonl.part").rename(output / "events.jsonl")
        summary["publication"]["file"] = "events.jsonl"
        summary["status"] = "complete" if summary["input_complete"] else "partial"
        summary["complete"] = summary["input_complete"]
        save_summary(output, summary)
        return summary
    except BaseException as exc:
        summary.update(status="interrupted" if isinstance(exc, (KeyboardInterrupt, SystemExit)) else "failed",
                       complete=False, error={"type": type(exc).__name__, "message": str(exc)})
        try:
            save_summary(output, summary)
        except Exception as report_error:
            exc.add_note(f"Could not save failure summary: {report_error}")
        raise
