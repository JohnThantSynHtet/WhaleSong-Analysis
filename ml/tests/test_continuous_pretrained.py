"""Real-model checks on publisher audio and generated long recordings."""

import json

import numpy as np
import pytest
import soundfile as sf

from whalesong_ml.artifacts import ROOT
from whalesong_ml.audio import load_window
from whalesong_ml.continuous import run_inference
from whalesong_ml.windows import WindowReader

pytestmark = pytest.mark.pretrained


def test_single_window_matches_direct(real_model, tmp_path):
    path = ROOT / "fixtures/audio/Eg.wav"
    output = tmp_path / "run"
    run_inference(real_model, WindowReader(path), output, batch_size=8)
    with (output / "predictions.jsonl").open() as stream:
        for line in stream:
            row = json.loads(line)
            direct = load_window(path, 24000, 120000, row["audio"]["start_seconds"])
            expected = real_model.predict(direct.samples[None])
            np.testing.assert_allclose([x["score"] for x in row["classes"]], expected["scores"][0], rtol=1e-4, atol=1e-5)
            np.testing.assert_allclose([x["logit"] for x in row["classes"]], expected["logits"][0], rtol=1e-4, atol=1e-4)


def test_full_recording_reproducible(real_model, tmp_path, monkeypatch):
    import socket
    def offline(*args, **kwargs):
        raise AssertionError("Inference must not access the network")
    monkeypatch.setattr(socket.socket, "connect", offline)
    path = tmp_path / "long.wav"
    sf.write(path, np.zeros(1800000), 2000, subtype="PCM_16")
    for name, size, block in (("first", 8, 4096), ("second", 5, 137)):
        reader = WindowReader(path, channel=0, block_frames=block)
        summary = run_inference(real_model, reader, tmp_path / name, batch_size=size)
        assert summary["status"] == "complete" and reader.closed
        assert summary["expected_windows"] == summary["inference"]["windows_succeeded"] == 896
        assert summary["publication"]["rows_written"] == 896
        assert summary["inference"]["audio_seconds"] == 900
        assert summary["prepared_audio"]["prepared_seconds"] == 900
        assert summary["inference"]["complete"] and summary["publication"]["complete"]
    with (tmp_path / "first/predictions.jsonl").open() as a, (tmp_path / "second/predictions.jsonl").open() as b:
        count = 0
        for i, (left, right) in enumerate(zip(a, b, strict=True)):
            x, y = json.loads(left), json.loads(right)
            assert x["audio"] == y["audio"]
            assert x["window_index"] == y["window_index"] == i
            assert x["audio"]["source_start_frame"] == i * 2000
            assert x["audio"]["source_end_frame"] == (i + 5) * 2000
            assert x["audio"]["padded_samples"] == 0
            assert [c["class_id"] for c in x["classes"]] == real_model.labels
            for field, tolerance in (("score", 1e-5), ("logit", 1e-4)):
                np.testing.assert_allclose([c[field] for c in x["classes"]],
                                           [c[field] for c in y["classes"]], rtol=1e-4, atol=tolerance)
            if i in (0, 447, 895):
                expected = real_model.predict(load_window(reader.path, 24000, 120000, i, channel=0).samples[None])
                np.testing.assert_allclose([c["score"] for c in x["classes"]], expected["scores"][0], rtol=1e-4, atol=1e-5)
            count += 1
        assert count == 896
