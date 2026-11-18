import json
from pathlib import Path

import pytest
from jsonschema import ValidationError

from whalesong_ml import detections
from test_detections import VALIDATOR, read_events


def partial(source, *, status="failed", count=2):
    path = source / "run.json"
    run = json.loads(path.read_text())
    run.update(status=status, error={"stage": "output", "type": "OSError", "message": "test", "batch_window_indices": []})
    run["publication"].update(rows_written=count, complete=False, file="predictions.jsonl.part",
                              source_end_frame=(count + 4) * 2000 if count else 0)
    (source / "predictions.jsonl").rename(source / "predictions.jsonl.part")
    path.write_text(json.dumps(run))


@pytest.mark.parametrize("status", ["failed", "interrupted"])
def test_partial_prefix(prediction_run, tmp_path, status):
    source = prediction_run([{"Eg": .9, "Bp": .7}, {"Eg": .8}, {"Eg": 1}])
    partial(source, status=status)
    with (source / "predictions.jsonl.part").open("a") as stream:
        stream.write('{"truncated":')
    with pytest.raises(ValueError, match="allow-partial"):
        detections.detect(source, tmp_path / "rejected")
    output = tmp_path / "events"
    summary = detections.detect(source, output, allow_partial=True)
    assert summary["status"] == "partial" and not summary["complete"]
    assert summary["coverage"]["rows_read"] == 2
    events = read_events(output)
    assert [e["class_id"] for e in events] == ["Bp", "Eg"]
    assert [e["potentially_truncated"] for e in events] == [False, True]
    assert events[-1]["max_score"] == .9 and events[-1]["end_seconds"] == 6


def test_partial_gap_remains_open(prediction_run, tmp_path):
    source = prediction_run([{"Eg": .9}, {}, {}])
    partial(source)
    output = tmp_path / "events"
    detections.detect(source, output, allow_partial=True, gap_seconds=1)
    event, = read_events(output)
    assert event["potentially_truncated"] and event["end_seconds"] == 5


def test_empty_acknowledged_prefix(prediction_run, tmp_path):
    source = prediction_run([{"Eg": .9}])
    partial(source, count=0)
    output = tmp_path / "events"
    summary = detections.detect(source, output, allow_partial=True)
    assert summary["coverage"]["rows_read"] == 0
    assert summary["status"] == "partial" and read_events(output) == []


def test_running_input_rejected(prediction_run, tmp_path):
    source = prediction_run([{}])
    partial(source, status="running", count=0)
    with pytest.raises(ValueError):
        detections.detect(source, tmp_path / "events", allow_partial=True)


def test_missing_acknowledged_row_is_not_a_negative(prediction_run, tmp_path):
    source = prediction_run([{"Eg": .9}, {}, {}])
    partial(source)
    path = source / "predictions.jsonl.part"
    path.write_text(path.read_text().splitlines()[0] + "\n")
    output = tmp_path / "events"
    with pytest.raises(ValueError):
        detections.detect(source, output, allow_partial=True)
    assert json.loads((output / "run.json").read_text())["status"] == "failed"
    assert not (output / "events.jsonl").exists()


@pytest.mark.parametrize("damage", ["missing", "duplicate", "malformed", "score", "nonfinite",
    "classes", "time", "padding", "channel", "held_out", "hash", "extra"])
def test_invalid_rows_fail_closed(prediction_run, tmp_path, damage):
    source = prediction_run([{"Eg": .9}, {}, {}])
    path = source / "predictions.jsonl"
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    if damage == "missing":
        rows.pop(1)
    elif damage == "duplicate":
        rows[1] = rows[0]
    elif damage == "score":
        rows[1]["classes"][0]["score"] = 1.1
    elif damage == "nonfinite":
        rows[1]["classes"][0]["logit"] = float("nan")
    elif damage == "classes":
        rows[1]["classes"].reverse()
    elif damage == "time":
        rows[1]["audio"]["start_seconds"] = .5
    elif damage == "padding":
        rows[1]["audio"]["padded_samples"] = 1
    elif damage == "channel":
        rows[1]["audio"].update(channel_policy="mean", selected_channel=None)
    elif damage == "held_out":
        rows[1]["audio"]["split"] = "test"
    elif damage == "hash":
        rows[1]["audio"]["sha256"] = "wrong"
    elif damage == "extra":
        rows.append(rows[-1])
    path.write_text("\n".join(json.dumps(row) for row in rows) + "\n")
    if damage == "malformed":
        path.write_text(path.read_text().splitlines()[0] + '\n{"bad":\n')
    output = tmp_path / "events"
    with pytest.raises((ValueError, ValidationError)):
        detections.detect(source, output)
    summary = json.loads((output / "run.json").read_text())
    VALIDATOR.validate(summary)
    assert summary["status"] == "failed" and not summary["complete"]
    assert not (output / "events.jsonl").exists()


@pytest.mark.parametrize("damage", ["coverage", "count", "model", "version"])
def test_invalid_summary(prediction_run, tmp_path, damage):
    source = prediction_run([{}])
    path = source / "run.json"
    run = json.loads(path.read_text())
    if damage == "coverage":
        run["inference"]["source_end_frame"] -= 1
    elif damage == "count":
        run["publication"]["rows_written"] = 2
    elif damage == "model":
        run["model"]["artifact_sha256"] = {}
    else:
        run["schema_version"] = "2.0"
    path.write_text(json.dumps(run))
    with pytest.raises((ValueError, ValidationError)):
        detections.detect(source, tmp_path / "events")
    assert not (tmp_path / "events").exists()


@pytest.mark.parametrize("failure", ["write", "flush", "rename", "summary"])
def test_publication_failures(prediction_run, tmp_path, monkeypatch, failure):
    source = prediction_run([{"Eg": .9}])
    output = tmp_path / "events"
    original_open, original_rename, original_replace = Path.open, Path.rename, Path.replace
    replacements = 0

    class BrokenStream:
        def __init__(self, stream):
            self.stream = stream

        def __enter__(self):
            return self

        def __exit__(self, *args):
            self.stream.close()

        def write(self, text):
            return self.stream.write(text[:10] if failure == "write" else text)

        def flush(self):
            self.stream.flush()
            raise OSError("failed flush")

    def open_file(path, *args, **kwargs):
        stream = original_open(path, *args, **kwargs)
        return BrokenStream(stream) if path.name == "events.jsonl.part" and args == ("x",) else stream

    def rename(path, target):
        if path.name == "events.jsonl.part":
            raise OSError("failed rename")
        return original_rename(path, target)

    def replace(path, target):
        nonlocal replacements
        if path.parent == output and path.name == "run.json.tmp":
            replacements += 1
            if replacements == 2:
                raise OSError("failed summary")
        return original_replace(path, target)

    if failure in {"write", "flush"}:
        monkeypatch.setattr(Path, "open", open_file)
    elif failure == "rename":
        monkeypatch.setattr(Path, "rename", rename)
    else:
        monkeypatch.setattr(Path, "replace", replace)
    with pytest.raises(OSError):
        detections.detect(source, output)
    summary = json.loads((output / "run.json").read_text())
    VALIDATOR.validate(summary)
    assert summary["status"] == "failed" and not summary["complete"]
    assert summary["publication"]["events_written"] == (0 if failure in {"write", "flush"} else 1)


def test_interrupt_and_existing_output(prediction_run, tmp_path, monkeypatch):
    source = prediction_run([{"Eg": .9}])
    output = tmp_path / "events"
    def interrupt(*args):
        raise KeyboardInterrupt()
    monkeypatch.setattr(detections, "write_prediction", interrupt)
    with pytest.raises(KeyboardInterrupt):
        detections.detect(source, output)
    summary = json.loads((output / "run.json").read_text())
    VALIDATOR.validate(summary)
    assert summary["status"] == "interrupted" and not summary["complete"]
    with pytest.raises(FileExistsError):
        detections.detect(source, output)


def test_failure_summary_error_is_visible(prediction_run, tmp_path, monkeypatch):
    source = prediction_run([{}])
    original = detections.save_summary
    calls = 0
    def fail_later(directory, summary):
        nonlocal calls
        calls += 1
        if calls > 1:
            raise OSError("summary storage failed")
        original(directory, summary)
    monkeypatch.setattr(detections, "save_summary", fail_later)
    output = tmp_path / "events"
    with pytest.raises(OSError) as caught:
        detections.detect(source, output)
    assert "Could not save failure summary" in caught.value.__notes__[0]
    assert json.loads((output / "run.json").read_text())["status"] == "running"


def test_changed_input_cannot_publish(prediction_run, tmp_path, monkeypatch):
    source = prediction_run([{"Eg": .9}])
    original = detections.group_events
    def change_after_read(*args):
        yield from original(*args)
        with (source / "predictions.jsonl").open("a") as stream:
            stream.write("\n")
    monkeypatch.setattr(detections, "group_events", change_after_read)
    output = tmp_path / "events"
    with pytest.raises(ValueError, match="Input changed"):
        detections.detect(source, output)
    assert not (output / "events.jsonl").exists()
