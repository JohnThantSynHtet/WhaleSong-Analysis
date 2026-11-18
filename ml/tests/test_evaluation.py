import pytest
from whalesong_ml.evaluation import aggregate_metrics, event_metrics, validate_splits


def test_unknown_coverage_is_not_negative():
    result = event_metrics([(1, 4), (8, 9)], [(2, 3)])
    assert result["known_event_recall"] == 1
    assert result["unmatched_predictions"] == 1
    assert all(result[k] is None for k in ("precision", "f1", "false_alarms_per_hour"))


def test_reviewed_metrics_and_overlapping_coverage():
    result = event_metrics([(1, 4), (8, 9)], [(2, 3), (5, 6)], reviewed_intervals=[(0, 7), (5, 10)])
    assert result["precision"] == result["known_event_recall"] == result["f1"] == .5
    assert result["false_alarms_per_hour"] == 360
    assert result["reviewed_hours"] == 10 / 3600


def test_one_prediction_cannot_count_as_multiple_events():
    result = event_metrics([(0, 5)], [(1, 2), (3, 4)])
    assert result["known_event_recall"] == .5
    assert result["known_annotation_coverage"] == 1


def test_maximum_matching_not_greedy():
    result = event_metrics([(0, 5), (1, 2)], [(1, 2), (3, 4)])
    assert result["matched_events"] == 2


def test_coverage_boundary_predictions_are_excluded():
    result = event_metrics([(0, 4), (2, 3)], [(2, 3)], reviewed_intervals=[(1, 5)])
    assert result["ignored_predictions"] == 1
    assert result["precision"] == 1
    with pytest.raises(ValueError):
        event_metrics([], [(0, 2)], reviewed_intervals=[(1, 5)])


def test_empty_and_negative_only_coverage():
    assert event_metrics([], [], reviewed_intervals=[])["false_alarms_per_hour"] is None
    result = event_metrics([(1, 2)], [], reviewed_intervals=[(0, 3600)])
    assert result["known_event_recall"] is None
    assert result["false_alarms_per_hour"] == 1
    assert result["precision"] == 0


@pytest.mark.parametrize("interval", [[(2, 1)], [(-1, 0)], [(0, float('nan'))]])
def test_invalid_intervals(interval):
    with pytest.raises(ValueError):
        event_metrics(interval, [])


@pytest.mark.parametrize("key", ["source_group", "sha256"])
def test_split_leakage_rejected(key):
    a = dict(split="development", source_group="day-a", sha256="a" * 64)
    b = dict(split="test", source_group="day-b", sha256="b" * 64)
    validate_splits([a, b])
    b[key] = a[key]
    with pytest.raises(ValueError):
        validate_splits([a, b])


def test_iou_rejects_overly_broad_detection():
    assert event_metrics([(0, 100)], [(1, 2)])["matched_events"] == 1
    assert event_metrics([(0, 100)], [(1, 2)], overlap_mode="iou")["matched_events"] == 0
    assert event_metrics([(1, 3)], [(2, 3)], overlap_mode="iou")["matched_events"] == 1
    with pytest.raises(ValueError):
        event_metrics([], [], overlap_mode="unknown")


def test_long_augmenting_path_does_not_exceed_recursion_limit():
    count = 1050
    annotations = [(i, i + .5) for i in range(count)]
    predictions = [(i, i + 1.5) for i in range(count - 1)] + [(0, .5)]
    assert event_metrics(predictions, annotations)["matched_events"] == count


@pytest.mark.parametrize("group", ["site:norway", "date:2023-12-02"])
def test_site_and_date_leakage_rejected(group):
    a = dict(split="validation", source_group="a", sha256="a" * 64, leakage_groups=[group])
    b = dict(split="test", source_group="b", sha256="b" * 64, leakage_groups=[group])
    with pytest.raises(ValueError, match="crosses"):
        validate_splits([a, b])
    b["split"] = "validation"
    validate_splits([a, b])


def test_explored_audio_cannot_be_held_out():
    record = dict(split="test", source_group="a", sha256="a" * 64, previously_explored=True)
    with pytest.raises(ValueError, match="Previously explored"):
        validate_splits([record])


def test_pooling_uses_counts_not_mean_recall():
    one = event_metrics([(0, 1)], [(0, 1)], reviewed_intervals=[(0, 3600)])
    two = event_metrics([], [(0, 1), (2, 3), (4, 5)], reviewed_intervals=[(0, 7200)])
    result = aggregate_metrics([one, two])
    assert result["known_event_recall"] == .25
    assert result["precision"] == 1
    assert result["f1"] == .4
    assert result["reviewed_hours"] == 3
    assert result["false_alarms_per_hour"] == 0


def test_pooling_does_not_turn_unknown_coverage_into_negatives():
    known = event_metrics([], [], reviewed_intervals=[(0, 3600)])
    unknown = event_metrics([(0, 1)], [])
    result = aggregate_metrics([known, unknown])
    assert all(result[k] is None for k in ("precision", "f1", "reviewed_hours", "false_alarms_per_hour"))
    assert aggregate_metrics([])["known_event_recall"] is None


def test_broad_detection_coverage_is_not_individual_call_recall():
    result = event_metrics([(0, 8)], [(1, 2), (3, 4), (5, 6)], reviewed_intervals=[(0, 10)])
    assert result["covered_known_events"] == result["known_events"] == 3
    assert result["matched_events"] == 1
    assert result["known_annotation_coverage"] == 1
    assert result["known_event_recall"] == pytest.approx(1 / 3)


def test_duplicate_intervals_can_inflate_matching_without_localization():
    result = event_metrics([(0, 8)] * 3, [(1, 2), (3, 4), (5, 6)])
    assert result["known_event_recall"] == 1
    localized = event_metrics([(0, 8)] * 3, [(1, 2), (3, 4), (5, 6)], overlap_mode="iou")
    assert localized["matched_events"] == 0


def test_coverage_pooling_uses_annotation_counts_and_respects_boundaries():
    a = event_metrics([(0, 4)], [(1, 2), (3, 4)], reviewed_intervals=[(0, 5)])
    b = event_metrics([(0, 3)], [(2, 3)], reviewed_intervals=[(1, 5)])
    pooled = aggregate_metrics([a, b])
    assert pooled["covered_known_events"] == 2
    assert pooled["known_annotation_coverage"] == pytest.approx(2 / 3)
    assert pooled["known_event_recall"] == pytest.approx(1 / 3)
    assert pooled["ignored_predictions"] == 1


def test_production_grouping_and_individual_call_matching(prediction_run, tmp_path):
    import json
    from whalesong_ml.detections import detect

    source = prediction_run([{"Oo": .9}, {"Oo": .8}, {"Oo": .7}])
    output = tmp_path / "events"
    detect(source, output)
    events = [json.loads(line) for line in (output / "events.jsonl").read_text().splitlines()]
    assert len(events) == 1
    event = events[0]
    assert event["supporting_windows"] == 3
    assert (event["start_seconds"], event["end_seconds"]) == (0, 7)
    result = event_metrics([(0, 7)], [(1, 2), (3, 4), (5, 6)])
    assert result["matched_events"] == 1
    assert result["covered_known_events"] == 3
