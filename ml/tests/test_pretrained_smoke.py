import numpy as np
import pytest
import soundfile as sf

from whalesong_ml.artifacts import ROOT, checked_file, manifest
from whalesong_ml.audio import load_window

pytestmark = pytest.mark.pretrained


def fixture_windows():
    recordings = manifest("manifest.json")["recordings"]
    windows = [load_window(checked_file(ROOT / "fixtures/audio", entry), 24000, 120000).samples
               for entry in recordings]
    return np.stack([*windows, np.zeros(120000, np.float32)])


def test_real_metadata_and_cpu(real_model):
    contract = manifest("model-contract.json")
    assert real_model.labels == contract["class_names"]
    assert real_model.sample_rate == 24000
    assert real_model.context_samples == 120000
    assert real_model.tf.config.get_visible_devices("GPU") == []


def test_real_wavs_silence_and_exported_score(real_model, tmp_path):
    windows = fixture_windows()
    silence_path = tmp_path / "silence.wav"
    sf.write(silence_path, np.zeros(real_model.context_samples), real_model.sample_rate)
    windows[-1] = load_window(silence_path, real_model.sample_rate, real_model.context_samples).samples
    results = real_model.predict(windows)
    # Compare directly with Google's exported scoring signature.
    tf = real_model.tf
    with tf.device("/CPU:0"):
        exported = real_model.raw.signatures["score"](
            waveform=tf.constant(windows[..., None]),
            context_step_samples=tf.constant(120000, tf.int64))["score"].numpy()
    assert exported.shape == (3, 1, 12)
    np.testing.assert_allclose(results["scores"], exported[:, 0], rtol=1e-5, atol=1e-5)
    assert np.isfinite(results["scores"]).all()
    assert np.all((results["scores"] >= 0) & (results["scores"] <= 1))
    # Demo clips are a sanity check, not an accuracy estimate.
    for i, label in enumerate(("Eg", "Mn")):
        target = real_model.labels.index(label)
        assert results["scores"][i, target] > results["scores"][-1, target]


def test_batch_and_repeated_inference_agree(real_model):
    windows = fixture_windows()
    batch = real_model.predict(windows)["logits"]
    for i, window in enumerate(windows):
        single = real_model.predict(window[None])["logits"][0]
        np.testing.assert_allclose(single, batch[i], rtol=1e-4, atol=1e-4)
    np.testing.assert_allclose(real_model.predict(windows)["logits"], batch, rtol=1e-5, atol=1e-5)


def test_offline_reload_reproduces_scores(real_model, monkeypatch):
    import socket
    import kagglehub
    from whalesong_ml.model import WhaleModel

    def no_network(*args, **kwargs):
        raise AssertionError("Offline inference attempted a download or Python network connection")

    monkeypatch.setattr(socket.socket, "connect", no_network)
    monkeypatch.setattr(socket, "create_connection", no_network)
    monkeypatch.setattr(kagglehub, "model_download", no_network)
    entry = manifest("manifest.json")["recordings"][0]
    wav = checked_file(ROOT / "fixtures/audio", entry)
    samples = load_window(wav, 24000, 120000).samples[None]
    expected = real_model.predict(samples)["scores"]
    reloaded = WhaleModel()
    np.testing.assert_allclose(reloaded.predict(samples)["scores"], expected, rtol=1e-5, atol=1e-5)


def test_real_whale_selected_stereo_channels(real_model, tmp_path):
    entry = manifest("manifest.json")["recordings"][0]
    path = checked_file(ROOT / "fixtures/audio", entry)
    mono = load_window(path, 24000, 120000).samples
    stereo = tmp_path / "whale-opposite-phase.wav"
    sf.write(stereo, np.column_stack((mono, -mono)), 24000, subtype="FLOAT")
    for channel, expected_waveform in [(0, mono), (1, -mono)]:
        selected = load_window(stereo, 24000, 120000, channel=channel)
        np.testing.assert_array_equal(selected.samples, expected_waveform)
        expected = real_model.predict(expected_waveform[None])["scores"]
        np.testing.assert_allclose(real_model.predict(selected.samples[None])["scores"],
                                   expected, rtol=1e-5, atol=1e-5)
    mixed = load_window(stereo, 24000, 120000, downmix="mean")
    np.testing.assert_allclose(real_model.predict(mixed.samples[None])["scores"],
                               real_model.predict(np.zeros((1, 120000), np.float32))["scores"],
                               rtol=1e-5, atol=1e-5)
