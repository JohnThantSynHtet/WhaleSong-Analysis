import json

import pytest
from jsonschema import Draft202012Validator, ValidationError

from whalesong_ml.artifacts import ROOT
from whalesong_ml.detections import LABELS, detect, group_events, settings

SCHEMA = json.loads((ROOT / "schemas/detection-v1.schema.json").read_text())
Draft202012Validator.check_schema(SCHEMA)
VALIDATOR = Draft202012Validator(SCHEMA)


def read_events(output):
    summary = json.loads((output / "run.json").read_text())
    VALIDATOR.validate(summary)
    events = [json.loads(line) for line in (output / summary["publication"]["file"]).read_text().splitlines()]
    for event in events:
        VALIDATOR.validate(event)
    assert sum(summary["class_counts"].values()) == summary["publication"]["events_written"] == len(events)
    return events


@pytest.mark.parametrize("score,expected", [(.499, 0), (.5, 1), (.501, 1)])
def test_threshold_boundary(prediction_run, tmp_path, score, expected):
    source = prediction_run([dict.fromkeys(LABELS, score)])
    output = tmp_path / "events"
    detect(source, output)
    events = read_events(output)
    assert [e["class_id"] for e in events] == (list(LABELS) if expected else [])
    assert all(e["max_score"] == score and e["supporting_windows"] == 1 for e in events)


def test_class_thresholds(prediction_run, tmp_path):
    source = prediction_run([{"Eg": .7, "Bp": .7}])
    output = tmp_path / "events"
    summary = detect(source, output, thresholds={"Eg": .8, "Bp": .6})
    assert [e["class_id"] for e in read_events(output)] == ["Bp"]
    assert summary["parameters"]["thresholds"]["Mn"] == .5


@pytest.mark.parametrize("overrides", [{"bad": .5}, {"Eg": True}, {"Eg": -1},
    {"Eg": 1.1}, {"Eg": float("nan")}, {"Eg": float("inf")}, {"Eg": "0.5"}, []])
def test_invalid_thresholds(overrides):
    with pytest.raises(ValueError):
        settings(overrides)


@pytest.mark.parametrize("gap", [-1, True, "nan", "inf", ".00001"])
def test_invalid_gap(gap):
    with pytest.raises(ValueError):
        settings(gap_seconds=gap)


@pytest.mark.parametrize("gap,counts", [(0, [2, 1, 1]), (1, [3, 1]), (2, [4])])
def test_gap_bridging(prediction_run, tmp_path, gap, counts):
    source = prediction_run([{"Eg": .5}, {"Eg": .6}, {}, {"Eg": .8}, {}, {}, {"Eg": .7}])
    output = tmp_path / "events"
    detect(source, output, gap_seconds=gap)
    events = read_events(output)
    assert [e["supporting_windows"] for e in events] == counts
    assert events[0]["start_seconds"] == 0 and events[-1]["end_seconds"] == 11
    assert max(e["max_score"] for e in events) == .8


def test_independent_classes_and_finalization_order(prediction_run, tmp_path):
    source = prediction_run([{"Eg": .8}, {"Eg": .7, "Bp": .9}, {"Eg": .6}, {"Eg": .5}])
    output = tmp_path / "events"
    detect(source, output)
    events = read_events(output)
    assert [e["class_id"] for e in events] == ["Bp", "Eg"]
    assert [e["start_seconds"] for e in events] == [1, 0]
    assert [e["supporting_windows"] for e in events] == [1, 4]


@pytest.mark.parametrize("rate,frames,scores,hop", [
    (2000, 5000, [{"Eg": .8}], 1),
    (2000, 13000, [{"Eg": .8}] * 3, 1),
    (44100, 44100 * 5 + 400, [{}, {"Eg": .8}], .0105),
])
def test_source_bounds_and_padding(prediction_run, tmp_path, rate, frames, scores, hop):
    source = prediction_run(scores, rate=rate, frames=frames, hop_seconds=hop)
    output = tmp_path / "events"
    detect(source, output)
    event, = read_events(output)
    assert event["source_end_frame"] == frames
    assert event["end_seconds"] == frames / rate
    assert event["start_seconds"] == event["source_start_frame"] / rate
    assert not event["potentially_truncated"]


def test_stable_ids_and_channels(prediction_run, tmp_path):
    ids = []
    for number, options in enumerate(({"channel": 0}, {"channel": 1}, {"downmix": "mean"})):
        source = prediction_run([{"Eg": .9}], channels=2, **options)
        first, second = tmp_path / f"a{number}", tmp_path / f"b{number}"
        detect(source, first)
        detect(source, second)
        assert (first / "events.jsonl").read_bytes() == (second / "events.jsonl").read_bytes()
        event, = read_events(first)
        assert event["selected_channel"] == options.get("channel")
        ids.append(event["event_id"])
    assert len(set(ids)) == 3


def test_schema_rejects_wrong_label(prediction_run, tmp_path):
    source = prediction_run([{"Eg": .9}])
    output = tmp_path / "events"
    detect(source, output)
    event, = read_events(output)
    event["class_label"] = "North Pacific right whale upcall"
    with pytest.raises(ValidationError):
        VALIDATOR.validate(event)


def test_grouping_streams_without_reading_ahead():
    run = {"parameters": {"hop_samples": 24000}, "model": {"handle": "test", "artifact_sha256": {}},
           "source_sha256": "test", "status": "complete"}
    consumed = 0

    def rows():
        nonlocal consumed
        for index in range(100000):
            consumed += 1
            yield {"window_index": index, "recording_id": "long", "audio": {
                "source_start_frame": index, "source_end_frame": index + 5, "source_sample_rate": 1,
                "start_seconds": index, "audio_end_seconds": index + 5,
                "channel_policy": "select", "selected_channel": 0},
                "classes": [{"class_id": key, "score": .9 if index % 2 == 0 else .1} for key in LABELS]}

    thresholds, gap = settings()
    events = group_events(rows(), run, thresholds, gap)
    assert next(events)["supporting_windows"] == 1
    assert consumed == 2
    events.close()


def test_long_event_keeps_bounded_state():
    import tracemalloc
    run = {"parameters": {"hop_samples": 24000}, "model": {"handle": "test", "artifact_sha256": {}},
           "source_sha256": "test", "status": "complete"}
    def rows():
        for index in range(10000):
            yield {"window_index": index, "recording_id": "long", "audio": {
                "source_start_frame": index, "source_end_frame": index + 5, "source_sample_rate": 1,
                "start_seconds": index, "audio_end_seconds": index + 5,
                "channel_policy": "select", "selected_channel": 0},
                "classes": [{"class_id": label, "score": .9} for label in LABELS]}
    thresholds, gap = settings()
    tracemalloc.start()
    try:
        events = list(group_events(rows(), run, thresholds, gap))
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert len(events) == 12 and all(e["supporting_windows"] == 10000 for e in events)
    assert peak < 2 * 1024 * 1024
