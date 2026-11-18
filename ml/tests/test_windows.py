"""Window scheduling, shared preprocessing and resource ownership contracts."""

import numpy as np
import pytest
import soundfile as sf

from whalesong_ml.audio import load_window
from whalesong_ml.windows import WindowReader, hop_samples


def wav(tmp_path, frames, rate=24000, channels=1):
    path = tmp_path / "window.wav"
    t = np.arange(frames) / rate
    signal = .3 * np.sin(2 * np.pi * 180 * t)
    if channels > 1:
        signal = np.column_stack([signal * (-1 if i % 2 else 1) for i in range(channels)])
    sf.write(path, signal, rate, subtype="FLOAT")
    return path


@pytest.mark.parametrize("frames,starts,valid", [
    (1, [0], 1), (24000, [0], 24000), (120000, [0], 120000),
    (120001, [0, 24000], 96001), (156000, [0, 24000, 48000], 108000),
    (240000, list(range(0, 144000, 24000)), 120000),
])
def test_boundaries_and_padding(tmp_path, frames, starts, valid):
    path = wav(tmp_path, frames)
    with WindowReader(path) as reader:
        windows = list(reader)
        assert reader.closed  # Final yield already closed the handle.
    assert [w.metadata["source_start_frame"] for w in windows] == starts
    assert windows[-1].metadata["valid_samples"] == valid
    assert windows[-1].metadata["padded_samples"] == 120000 - valid
    assert np.count_nonzero(windows[-1].samples[valid:]) == 0
    assert all(w.samples.shape == (120000,) and w.samples.dtype == np.float32 for w in windows)
    assert reader.coverage()["source_end_frame"] == frames
    assert reader.coverage()["prepared_seconds"] == frames / 24000
    assert reader.coverage()["complete"] and not reader.coverage()["inference_performed"]


@pytest.mark.parametrize("rate", [2000, 8000, 24000, 44100, 48000])
def test_resampling_across_blocks(tmp_path, rate):
    path = wav(tmp_path, int(rate * 6.3), rate)
    expected = None
    for block in (137, 4096, 1000000):
        with WindowReader(path, block_frames=block) as reader:
            result = list(reader)
        assert reader.peak_buffer_frames <= rate * 5
        if expected is None:
            expected = result
        for i, window in enumerate(result):
            reference = load_window(path, 24000, 120000, i)
            np.testing.assert_array_equal(window.samples, reference.samples)
            np.testing.assert_array_equal(window.samples, expected[i].samples)
            assert window.metadata == expected[i].metadata
        # Interior tone retains its frequency after resampling.
        peak = np.argmax(abs(np.fft.rfft(result[0].samples))) / 5
        assert peak == pytest.approx(180, abs=.2)


def test_fractional_hop_uses_integer_grid(tmp_path):
    path = wav(tmp_path, 44100 * 8, 44100)
    with WindowReader(path, hop_seconds=.0105, block_frames=511) as reader:
        previous = -1
        for i, window in enumerate(reader):
            metadata = window.metadata
            start = i * 252 * 44100 // 24000
            assert metadata["grid_start_sample"] == i * 252
            assert metadata["source_start_frame"] == start > previous
            assert metadata["start_seconds"] == start / 44100
            assert 0 <= metadata["nominal_start_seconds"] - metadata["start_seconds"] < 1 / 44100
            previous = start
    assert reader.coverage()["prepared_seconds"] == 8


@pytest.mark.parametrize("selection", [{"channel": 0}, {"channel": 1}, {"channel": 2}, {"downmix": "mean"}])
def test_multichannel_reuses_policy(tmp_path, selection):
    path = wav(tmp_path, 48000 * 6, 48000, channels=3)
    with WindowReader(path, block_frames=97, **selection) as reader:
        for i, window in enumerate(reader):
            expected = load_window(path, 24000, 120000, i, **selection)
            np.testing.assert_array_equal(window.samples, expected.samples)
            assert window.metadata["selected_channel"] == expected.selected_channel
            assert window.metadata["channel_policy"] == expected.channel_policy


def test_opposite_phase_and_mono(tmp_path):
    path = wav(tmp_path, 2000, 2000, channels=2)
    with pytest.raises(ValueError, match="select a zero-based channel"):
        with WindowReader(path):
            pass
    for selection in ({"channel": 0}, {"channel": 1}, {"downmix": "mean"}):
        with WindowReader(path, **selection) as reader:
            samples = next(reader).samples
        assert (np.max(abs(samples)) == 0) == ("downmix" in selection)
    path = wav(tmp_path, 2000, 2000)
    with WindowReader(path) as reader:
        assert next(reader).metadata["selected_channel"] == 0


@pytest.mark.parametrize("options", [
    {"hop_seconds": 0}, {"hop_seconds": -1}, {"hop_seconds": 5.1},
    {"hop_seconds": float("nan")}, {"hop_seconds": float("inf")},
    {"hop_seconds": .00001}, {"hop_seconds": True},
    {"block_frames": 0}, {"block_frames": 1.5}, {"block_frames": True},
    {"channel": -1}, {"channel": True}, {"channel": 1.5},
    {"channel": 0, "downmix": "mean"}, {"downmix": "sum"},
])
def test_invalid_options(tmp_path, options):
    with pytest.raises(ValueError):
        WindowReader(tmp_path / "missing.wav", **options)


@pytest.mark.parametrize("kind", ["empty", "corrupt", "nonwav", "bad_channel", "tiny_hop"])
def test_open_failure_closes(tmp_path, kind):
    path = wav(tmp_path, 2000 if kind != "empty" else 0, 2000)
    options = {}
    if kind == "corrupt":
        path.write_bytes(b"corrupt")
    if kind == "nonwav":
        sf.write(path, np.zeros(2000), 2000, format="FLAC")
    if kind == "bad_channel":
        options["channel"] = 1
    if kind == "tiny_hop":
        options["hop_seconds"] = .000125  # 3 target samples, less than a native sample.
    reader = WindowReader(path, **options)
    with pytest.raises((ValueError, sf.LibsndfileError)):
        with reader:
            pass
    assert reader.closed and reader.coverage()["status"] == "failed"


def test_cleanup_on_break_and_consumer_error(tmp_path):
    path = wav(tmp_path, 24000 * 10)
    for raise_error in (False, True):
        reader = WindowReader(path)
        try:
            with reader:
                for window in reader:
                    assert window.metadata["window_index"] == 0
                    if raise_error:
                        raise RuntimeError("consumer failure")
                    break
        except RuntimeError:
            assert raise_error
        assert reader.closed
        assert reader.coverage()["status"] == "stopped_early"
        assert reader.coverage()["prepared_seconds"] == 5
        assert not reader.complete
        reader.close()  # Idempotent.


def test_read_error_preserves_only_successful_coverage(tmp_path, monkeypatch):
    path = wav(tmp_path, 24000 * 10)
    with WindowReader(path) as reader:
        next(reader)
        def short_read(*args, **kwargs):
            return np.zeros((0, 1))
        monkeypatch.setattr(reader._source, "read", short_read)
        with pytest.raises(ValueError, match="short WAV read"):
            next(reader)
        assert reader.closed and reader.status == "failed"
        assert reader.coverage()["prepared_seconds"] == 5


def test_nonfinite_error_closes_without_claiming_coverage(tmp_path):
    path = tmp_path / "nan.wav"
    sf.write(path, [0, float("nan")], 24000, subtype="FLOAT")
    with WindowReader(path) as reader:
        with pytest.raises(ValueError, match="nonfinite"):
            next(reader)
        assert reader.closed and reader.prepared_frames == 0


def test_context_required_and_reader_single_use(tmp_path):
    reader = WindowReader(wav(tmp_path, 24000))
    with pytest.raises(RuntimeError, match="with"):
        next(reader)
    assert reader.closed
    with reader:
        list(reader)
    with pytest.raises(RuntimeError, match="single-use"):
        with reader:
            pass


def test_hop_five_and_output_ownership(tmp_path):
    path = wav(tmp_path, 24000 * 11)
    with WindowReader(path, hop_seconds=5) as reader:
        first = next(reader)
        saved = first.samples.copy()
        remainder = list(reader)
    np.testing.assert_array_equal(first.samples, saved)
    assert [w.metadata["source_start_frame"] for w in remainder] == [120000, 240000]
    assert remainder[-1].metadata["valid_samples"] == 24000
    assert hop_samples("0.125") == 3000
