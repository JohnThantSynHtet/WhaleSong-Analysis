"""Offline event scoring; unreviewed audio is never a confirmed negative."""

import math


def _intervals(values):
    result = []
    for start, end in values:
        if not all(math.isfinite(x) for x in (start, end)) or not 0 <= start < end:
            raise ValueError("Intervals must have finite 0 <= start < end")
        result.append((start, end))
    return result


def event_metrics(predictions, annotations, *, reviewed_intervals=None, minimum_overlap=0.5,
                  overlap_mode="annotation"):
    """Score one recording/channel/class using one-to-one event matching.

    A match covers at least minimum_overlap of the annotated event. Report
    known-event recall when annotation coverage is unknown; precision, F1 and
    false alarms/hour require explicitly exhaustive reviewed intervals for this
    class. Predictions crossing their boundaries are excluded, not clipped.
    Use overlap_mode="iou" to penalize overly broad predicted intervals.
    """
    if not math.isfinite(minimum_overlap) or not 0 < minimum_overlap <= 1:
        raise ValueError("minimum_overlap must be in (0, 1]")
    if overlap_mode not in {"annotation", "iou"}:
        raise ValueError("overlap_mode must be annotation or iou")
    predicted, truth = _intervals(predictions), _intervals(annotations)
    ignored = 0
    hours = None
    if reviewed_intervals is not None:
        coverage = sorted(_intervals(reviewed_intervals))
        merged = []
        for start, end in coverage:
            if merged and start <= merged[-1][1]:
                merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
            else:
                merged.append((start, end))

        def contained(event):
            return any(start <= event[0] and event[1] <= end for start, end in merged)

        if any(not contained(event) for event in truth):
            raise ValueError("Annotations must lie inside exhaustive reviewed coverage")
        kept = [event for event in predicted if contained(event)]
        ignored = len(predicted) - len(kept)
        predicted = kept
        hours = sum(end - start for start, end in merged) / 3600
    edges = []
    for a, b in predicted:
        adjacent = []
        for j, (start, end) in enumerate(truth):
            intersection = max(0, min(b, end) - max(a, start))
            denominator = end - start
            if overlap_mode == "iou":
                denominator += b - a - intersection
            if intersection / denominator >= minimum_overlap:
                adjacent.append(j)
        edges.append(adjacent)
    # Augmenting paths avoid greedy matches stealing another event's only match.
    matches = {}
    assigned = {}

    for root in range(len(predicted)):
        pending = [root]
        parents = {}
        found = False
        for i in pending:
            for j in edges[i]:
                if j in parents:
                    continue
                parents[j] = i
                if j in matches:
                    pending.append(matches[j])
                    continue
                # Walk the augmenting path without recursion on long recordings.
                while True:
                    i = parents[j]
                    previous = assigned.get(i)
                    matches[j] = i
                    assigned[i] = j
                    if previous is None:
                        break
                    j = previous
                found = True
                break
            if found:
                break
    tp = len(matches)
    fn = len(truth) - tp
    unmatched = len(predicted) - tp
    recall = tp / len(truth) if truth else None
    evaluable = hours is not None and hours > 0
    precision = tp / len(predicted) if evaluable and predicted else None
    f1 = 2 * tp / (2 * tp + unmatched + fn) if evaluable and (2 * tp + unmatched + fn) else None
    covered = sum(any(j in edge for edge in edges) for j in range(len(truth)))
    return {"known_events": len(truth), "covered_known_events": covered,
            "matched_events": tp, "missed_known_events": fn,
            "unmatched_predictions": unmatched, "ignored_predictions": ignored,
            "known_event_recall": recall, "precision": precision, "f1": f1,
            "false_alarms_per_hour": unmatched / hours if evaluable else None,
            "reviewed_hours": hours,
            "known_annotation_coverage": covered / len(truth) if truth else None}


def validate_splits(records):
    """Keep duplicate audio and related source recordings in a single split.

    Call before inference. source_group identifies the original deployment/day
    or recording, so excerpts and channels cannot masquerade as independent data.
    leakage_groups adds independent constraints such as site and encounter/date.
    Previously explored recordings must remain in development.
    """
    groups, hashes, leakage = {}, {}, {}
    for record in records:
        split, group, digest = record["split"], record["source_group"], record["sha256"]
        if split not in {"development", "validation", "test"} or not group:
            raise ValueError("Explicit split and source_group are required")
        if record.get("previously_explored", False) and split != "development":
            raise ValueError("Previously explored audio must remain in development")
        if len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
            raise ValueError("Expected a SHA-256 fingerprint")
        extra = record.get("leakage_groups", [])
        if not isinstance(extra, list) or any(not isinstance(key, str) or not key for key in extra):
            raise ValueError("leakage_groups must be a list of nonempty identifiers")
        constraints = [(groups, group), (hashes, digest)] + [(leakage, key) for key in extra]
        for mapping, key in constraints:
            if key in mapping and mapping[key] != split:
                raise ValueError("Related or duplicate audio crosses dataset splits")
            mapping[key] = split


def aggregate_metrics(results):
    """Pool counts, not per-file ratios; unknown coverage stays unknown."""
    results = list(results)
    totals = {key: sum(r[key] for r in results) for key in
              ("known_events", "covered_known_events", "matched_events", "missed_known_events",
               "unmatched_predictions", "ignored_predictions")}
    tp, fn, fp = (totals[k] for k in ("matched_events", "missed_known_events", "unmatched_predictions"))
    hours = (sum(r["reviewed_hours"] for r in results)
             if results and all(r["reviewed_hours"] is not None for r in results) else None)
    evaluable = hours is not None and hours > 0
    totals.update(known_event_recall=tp / (tp + fn) if tp + fn else None,
                  known_annotation_coverage=totals["covered_known_events"] / totals["known_events"]
                  if totals["known_events"] else None,
                  precision=tp / (tp + fp) if evaluable and tp + fp else None,
                  f1=2 * tp / (2 * tp + fp + fn) if evaluable and 2 * tp + fp + fn else None,
                  false_alarms_per_hour=fp / hours if evaluable else None,
                  reviewed_hours=hours)
    return totals
