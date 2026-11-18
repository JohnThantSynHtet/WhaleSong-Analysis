import json
from pathlib import Path

from jsonschema import Draft202012Validator, ValidationError

import numpy as np
import pytest
import soundfile as sf

from whalesong_ml import continuous
from whalesong_ml.artifacts import ROOT, manifest
from whalesong_ml.windows import WindowReader


SCHEMA = json.loads((ROOT / "schemas/prediction-v1.schema.json").read_text())
Draft202012Validator.check_schema(SCHEMA)
VALIDATOR = Draft202012Validator(SCHEMA)


class FakeModel:
    labels = manifest("model-contract.json")["class_names"]
    sample_rate = 24000
    context_samples = 120000

    def __init__(self):
        self.calls = []

    def metadata(self):
        return {"test_double": True}

    def predict(self, samples):
        self.calls.append(samples.shape)
        assert samples.dtype == np.float32
        logits = np.tile(np.arange(12, dtype=np.float32) - 6, (len(samples), 1))
        scores = np.tile(np.linspace(.01, .99, 12, dtype=np.float32), (len(samples), 1))
        return {"logits": logits, "scores": scores}


def audio(tmp_path, duration=12, channels=1):
    path = tmp_path / "input.wav"
    sf.write(path, np.zeros((int(2000 * duration), channels)), 2000, subtype="FLOAT")
    return path


def rows(directory, partial=False):
    name = "predictions.jsonl.part" if partial else "predictions.jsonl"
    result = [json.loads(line) for line in (directory / name).read_text().splitlines()]
    VALIDATOR.validate(json.loads((directory / "run.json").read_text()))
    for row in result:
        VALIDATOR.validate(row)
    return result


@pytest.mark.parametrize("batch_size", [1, 3, 8, 20])
def test_batch_predictions(tmp_path, batch_size):
    model = FakeModel()
    reader = WindowReader(audio(tmp_path), recording_id="stable-id")
    output = tmp_path / "run"
    summary = continuous.run_inference(model, reader, output, batch_size=batch_size)
    predictions = rows(output)
    assert summary["schema_version"] == "1.0" and summary["status"] == "complete"
    assert summary["expected_windows"] == len(predictions) == 8
    assert sum(shape[0] for shape in model.calls) == 8
    assert all(0 < shape[0] <= batch_size and shape[1] == 120000 for shape in model.calls)
    for i, prediction in enumerate(predictions):
        assert prediction["window_index"] == i
        assert prediction["recording_id"] == "stable-id"
        assert prediction["audio"]["source_start_frame"] == i * 2000
        assert prediction["audio"]["source_end_frame"] == (i + 5) * 2000
        assert prediction["audio"]["selected_channel"] == 0
        assert [c["class_id"] for c in prediction["classes"]] == model.labels
        np.testing.assert_array_equal([c["score"] for c in prediction["classes"]],
                                      np.linspace(.01, .99, 12, dtype=np.float32))
        np.testing.assert_array_equal([c["logit"] for c in prediction["classes"]], np.arange(12)-6)
    assert summary["inference"]["audio_seconds"] == 12  # Not 8 * 5.
    assert summary["inference"]["windows_succeeded"] == 8
    assert summary["inference"]["complete"] and summary["publication"]["complete"]
    assert summary["prepared_audio"]["complete"] and not summary["prepared_audio"]["inference_performed"]
    assert json.loads((output / "run.json").read_text()) == summary
    assert reader.closed and not (output / "predictions.jsonl.part").exists()


@pytest.mark.parametrize("selection", [{"channel": 0}, {"channel": 1}, {"downmix": "mean"}])
def test_short_stereo_padding_metadata(tmp_path, selection):
    reader = WindowReader(audio(tmp_path, 2.5, 2), **selection)
    output = tmp_path / "run"
    summary = continuous.run_inference(FakeModel(), reader, output)
    window = rows(output)[0]["audio"]
    assert window["padded_samples"] == 60000
    assert window["audio_end_seconds"] == 2.5 and window["window_end_seconds"] == 5
    assert window["selected_channel"] == selection.get("channel")
    assert summary["inference"]["audio_seconds"] == 2.5


def test_inference_failure_keeps_partial_results(tmp_path):
    class Failing(FakeModel):
        def predict(self, samples):
            if self.calls:
                raise RuntimeError("injected model failure")
            return super().predict(samples)
    output = tmp_path / "run"
    reader = WindowReader(audio(tmp_path))
    with pytest.raises(continuous.InferenceFailure) as caught:
        continuous.run_inference(Failing(), reader, output, batch_size=2)
    summary = caught.value.summary
    assert summary["prepared_audio"]["prepared_seconds"] == 8
    assert summary["inference"]["audio_seconds"] == 6
    assert summary["inference"]["windows_succeeded"] == 2
    assert summary["publication"]["rows_written"] == 2
    assert summary["error"]["batch_window_indices"] == [2, 3]
    assert summary["error"]["stage"] == "inference"
    assert [r["window_index"] for r in rows(output, True)] == [0, 1]
    assert not summary["inference"]["complete"] and not summary["publication"]["complete"]
    assert not (output / "predictions.jsonl").exists() and reader.closed


def test_preparation_failure(tmp_path):
    path = audio(tmp_path)
    data = np.zeros(24000)
    data[13000] = float("nan")  # Third context fails, after first two were scored.
    sf.write(path, data, 2000, subtype="FLOAT")
    reader = WindowReader(path)
    output = tmp_path / "run"
    with pytest.raises(continuous.InferenceFailure) as caught:
        continuous.run_inference(FakeModel(), reader, output, batch_size=2)
    summary = caught.value.summary
    assert summary["error"]["stage"] == "preparation"
    assert summary["inference"]["windows_succeeded"] == 2
    assert len(rows(output, True)) == 2 and reader.closed


def test_output_failure_separates_scored_and_published(tmp_path, monkeypatch):
    original = continuous.write_prediction
    def fail(stream, prediction):
        if prediction["window_index"] == 2:
            raise OSError("injected disk error")
        original(stream, prediction)
    monkeypatch.setattr(continuous, "write_prediction", fail)
    reader = WindowReader(audio(tmp_path))
    output = tmp_path / "run"
    with pytest.raises(continuous.InferenceFailure) as caught:
        continuous.run_inference(FakeModel(), reader, output, batch_size=4)
    summary = caught.value.summary
    assert summary["inference"]["windows_succeeded"] == 4
    assert summary["publication"]["rows_written"] == 2
    assert summary["publication"]["source_end_frame"] == 12000
    assert summary["error"]["stage"] == "output" and reader.closed


@pytest.mark.parametrize("damage", ["shape", "nan", "range", "logits", "missing", "dtype"])
def test_invalid_model_output(tmp_path, damage):
    class Invalid(FakeModel):
        def predict(self, samples):
            result = super().predict(samples)
            if damage == "shape":
                result["scores"] = result["scores"][:, :11]
            elif damage == "missing":
                del result["logits"]
            elif damage == "dtype":
                result["logits"] = result["logits"].astype(np.int32)
            else:
                result["logits" if damage == "logits" else "scores"][0, 0] = {
                    "nan": np.nan, "range": 2, "logits": np.inf}[damage]
            return result
    reader = WindowReader(audio(tmp_path))
    with pytest.raises(continuous.InferenceFailure) as caught:
        continuous.run_inference(Invalid(), reader, tmp_path / "run")
    assert caught.value.summary["inference"]["windows_succeeded"] == 0
    assert reader.closed


@pytest.mark.parametrize("batch_size", [0, -1, 1.5, True])
def test_invalid_batch_size(tmp_path, batch_size):
    with pytest.raises(ValueError, match="batch_size"):
        continuous.run_inference(FakeModel(), WindowReader(audio(tmp_path)), tmp_path / "run", batch_size=batch_size)
    assert not (tmp_path / "run").exists()


def test_contract_order_and_existing_output_are_protected(tmp_path):
    path = audio(tmp_path)
    model = FakeModel()
    model.labels = list(reversed(model.labels))
    with pytest.raises(ValueError, match="contract"):
        continuous.run_inference(model, WindowReader(path), tmp_path / "run")
    output = tmp_path / "run"
    output.mkdir()
    (output / "sentinel").write_text("preserve")
    with pytest.raises(FileExistsError):
        continuous.run_inference(FakeModel(), WindowReader(path), output)
    assert (output / "sentinel").read_text() == "preserve"


@pytest.mark.parametrize("split", ["validation", "test"])
def test_held_out_manifest_inference_rejected(tmp_path, split):
    reader = WindowReader(audio(tmp_path))
    reader.provenance["split"] = split
    with pytest.raises(ValueError, match="development-only"):
        continuous.run_inference(FakeModel(), reader, tmp_path / "run")
    assert reader.closed


def test_interrupt_is_persisted_and_closes_reader(tmp_path):
    class Interrupt(FakeModel):
        def predict(self, samples):
            raise KeyboardInterrupt()
    reader = WindowReader(audio(tmp_path))
    with pytest.raises(KeyboardInterrupt):
        continuous.run_inference(Interrupt(), reader, tmp_path / "run")
    summary = json.loads((tmp_path / "run/run.json").read_text())
    assert summary["status"] == "interrupted" and reader.closed
    VALIDATOR.validate(summary)
    assert summary["inference"]["windows_succeeded"] == 0


def test_failure_report_storage_error_is_exposed(tmp_path, monkeypatch):
    def fail(*args):
        raise OSError("storage unavailable")
    monkeypatch.setattr(continuous, "save_summary", fail)
    reader = WindowReader(audio(tmp_path))
    with pytest.raises(continuous.InferenceFailure, match="failure summary could not be persisted") as caught:
        continuous.run_inference(FakeModel(), reader, tmp_path / "run")
    assert caught.value.summary["error"]["report_error"] == "storage unavailable"
    assert reader.closed


def test_versioned_schema_matches_published_shape(tmp_path):
    output = tmp_path / "run"
    summary = continuous.run_inference(FakeModel(), WindowReader(audio(tmp_path, 2)), output)
    prediction = rows(output)[0]
    for name, value in (("run", summary), ("prediction", prediction), ("audio", prediction["audio"])):
        definition = SCHEMA["$defs"][name]
        assert set(definition["required"]) <= value.keys()
    classes = SCHEMA["$defs"]["prediction"]["properties"]["classes"]
    assert len(prediction["classes"]) == classes["minItems"] == classes["maxItems"] == 12
    assert [item["properties"]["class_id"]["const"] for item in classes["prefixItems"]] == FakeModel.labels
    assert SCHEMA["$defs"]["prediction"]["properties"]["schema_version"]["const"] == continuous.SCHEMA_VERSION


@pytest.mark.parametrize("damage", ["score", "class", "timestamp", "missing"])
def test_schema_rejects_invalid_prediction(tmp_path, damage):
    output = tmp_path / "run"
    continuous.run_inference(FakeModel(), WindowReader(audio(tmp_path, 2)), output)
    prediction = rows(output)[0]
    if damage == "score":
        prediction["classes"][0]["score"] = 2
    elif damage == "class":
        prediction["classes"].reverse()
    elif damage == "timestamp":
        prediction["audio"]["source_start_frame"] = "zero"
    else:
        del prediction["recording_id"]
    with pytest.raises(ValidationError):
        VALIDATOR.validate(prediction)


@pytest.mark.parametrize("failure", ["rename", "summary_once", "summary_persistent"])
def test_publication_failure(tmp_path, monkeypatch, failure):
    output = tmp_path / "run"
    reader = WindowReader(audio(tmp_path, 2))
    original_rename, original_replace = Path.rename, Path.replace
    replacements = 0

    def rename(path, target):
        if path.name == "predictions.jsonl.part":
            raise OSError("rename failed")
        return original_rename(path, target)

    def replace(path, target):
        nonlocal replacements
        if path.name == "run.json.tmp":
            replacements += 1
            if replacements == 2 or (failure == "summary_persistent" and replacements > 2):
                raise OSError("summary replace failed")
        return original_replace(path, target)

    monkeypatch.setattr(Path, "rename" if failure == "rename" else "replace",
                        rename if failure == "rename" else replace)
    with pytest.raises(continuous.InferenceFailure) as caught:
        continuous.run_inference(FakeModel(), reader, output)
    disk = json.loads((output / "run.json").read_text())
    VALIDATOR.validate(disk)
    VALIDATOR.validate(caught.value.summary)
    assert disk["status"] != "complete" and reader.closed
    assert caught.value.summary["error"]["stage"] == "publication"
    assert len(rows(output, partial=failure == "rename")) == 1
    assert caught.value.summary["publication"]["complete"] == (failure != "rename")


@pytest.mark.parametrize("failure", ["write", "short_write", "flush"])
def test_partial_row_failure(tmp_path, monkeypatch, failure):
    original = Path.open

    class BrokenStream:
        def __init__(self, stream):
            self.stream = stream
            self.count = 0

        def __enter__(self):
            return self

        def __exit__(self, *args):
            self.stream.close()

        def write(self, value):
            self.count += 1
            if failure in {"write", "short_write"} and self.count == 3:
                count = self.stream.write(value[:20])
                if failure == "short_write":
                    return count
                raise OSError("partial line")
            return self.stream.write(value)

        def flush(self):
            self.stream.flush()
            if failure == "flush" and self.count == 3:
                raise OSError("flush failed")

    def open_stream(path, *args, **kwargs):
        stream = original(path, *args, **kwargs)
        return BrokenStream(stream) if path.name == "predictions.jsonl.part" and args == ("x",) else stream

    monkeypatch.setattr(Path, "open", open_stream)
    output = tmp_path / "run"
    reader = WindowReader(audio(tmp_path))
    with pytest.raises(continuous.InferenceFailure) as caught:
        continuous.run_inference(FakeModel(), reader, output, batch_size=4)
    summary = caught.value.summary
    VALIDATOR.validate(summary)
    assert summary["publication"]["rows_written"] == 2
    assert summary["inference"]["windows_succeeded"] == 4
    assert reader.closed and not (output / "predictions.jsonl").exists()
    lines = (output / "predictions.jsonl.part").read_text().splitlines()
    for index, line in enumerate(lines[:2]):
        row = json.loads(line)
        VALIDATOR.validate(row)
        assert row["window_index"] == index
    assert len(lines) == 3
