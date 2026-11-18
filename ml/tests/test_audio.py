import numpy as np
import pytest
import soundfile as sf

from whalesong_ml.audio import load_window


def test_pcm_amplitude_and_no_gain_normalization(tmp_path):
    path = tmp_path / "pcm.wav"
    sf.write(path, np.array([-32768, -16384, 0, 16384, 32767], dtype=np.int16), 24000,
             subtype="PCM_16")
    audio = load_window(path, 24000, 120000)
    np.testing.assert_array_equal(audio.samples[:5], np.array([-1, -.5, 0, .5, 32767/32768], np.float32))
    assert audio.valid_samples == 5
    assert audio.padded_samples == 119995
    assert np.count_nonzero(audio.samples[5:]) == 0


def test_stereo_mean_and_explicit_window(tmp_path):
    path = tmp_path / "stereo.wav"
    values = np.column_stack((np.full(240000, .5), np.full(240000, -.25)))
    sf.write(path, values, 24000, subtype="FLOAT")
    audio = load_window(path, 24000, 120000, 2, downmix="mean")
    np.testing.assert_array_equal(audio.samples, np.full(120000, .125, dtype=np.float32))
    assert audio.source_duration_seconds == 10
    assert audio.source_channels == 2
    assert audio.start_seconds == 2
    assert audio.metadata()["channel_policy"] == "mean"
    assert audio.metadata()["selected_channel"] is None


@pytest.mark.parametrize("selection", [{}, {"channel": 0}, {"downmix": "mean"}])
def test_mono_channel_policy(tmp_path, selection):
    path = tmp_path / "mono.wav"
    sf.write(path, np.full(24000, .25), 24000, subtype="FLOAT")
    audio = load_window(path, 24000, 120000, **selection)
    np.testing.assert_array_equal(audio.samples[:24000], np.full(24000, .25, np.float32))
    assert audio.selected_channel == (None if "downmix" in selection else 0)
    assert audio.channel_policy == ("mean" if "downmix" in selection else "select")


@pytest.mark.parametrize("channel", [0, 1, 2])
def test_multichannel_selection(tmp_path, channel):
    path = tmp_path / "multichannel.wav"
    data = np.tile([.25, -.5, .75], (48000, 1))
    sf.write(path, data, 48000, subtype="FLOAT")
    audio = load_window(path, 24000, 120000, channel=channel)
    # Compare to the same channel saved alone, including resampling and padding.
    mono = tmp_path / "selected.wav"
    sf.write(mono, data[:, channel], 48000, subtype="FLOAT")
    expected = load_window(mono, 24000, 120000)
    np.testing.assert_array_equal(audio.samples, expected.samples)
    assert audio.metadata()["selected_channel"] == channel
    assert audio.channel_policy == "select"


@pytest.mark.parametrize("selection", [{}, {"channel": -1}, {"channel": 2},
    {"channel": 0.5}, {"channel": True}, {"channel": "1"},
    {"channel": 0, "downmix": "mean"}, {"downmix": "sum"}])
def test_invalid_channel_selection(tmp_path, selection):
    path = tmp_path / "stereo.wav"
    sf.write(path, np.zeros((100, 2)), 24000)
    with pytest.raises(ValueError, match="[Cc]hannel|downmix"):
        load_window(path, 24000, 120000, **selection)


def test_mono_rejects_channel_one(tmp_path):
    path = tmp_path / "mono.wav"
    sf.write(path, np.zeros(100), 24000)
    with pytest.raises(ValueError, match="valid indices: 0..0"):
        load_window(path, 24000, 120000, channel=1)


def test_opposite_phase_requires_explicit_downmix(tmp_path):
    path = tmp_path / "opposite.wav"
    signal = (.5 * np.sin(2 * np.pi * 200 * np.arange(24000) / 24000)).astype(np.float32)
    sf.write(path, np.column_stack((signal, -signal)), 24000, subtype="FLOAT")
    with pytest.raises(ValueError, match="select a zero-based channel"):
        load_window(path, 24000, 120000)
    left = load_window(path, 24000, 120000, channel=0)
    right = load_window(path, 24000, 120000, channel=1)
    mixed = load_window(path, 24000, 120000, downmix="mean")
    np.testing.assert_array_equal(left.samples[:24000], signal)
    np.testing.assert_array_equal(right.samples[:24000], -signal)
    assert np.max(np.abs(left.samples)) > .49
    assert np.count_nonzero(mixed.samples) == 0


@pytest.mark.parametrize("rate", [8000, 44100, 48000])
def test_resampling_preserves_time_and_tone(tmp_path, rate):
    path = tmp_path / "tone.wav"
    t = np.arange(rate * 2) / rate
    sf.write(path, .3 * np.sin(2 * np.pi * 440 * t), rate, subtype="FLOAT")
    audio = load_window(path, 24000, 120000)
    assert audio.valid_samples == 48000
    assert audio.padded_samples == 72000
    assert audio.samples.dtype == np.float32
    peak = np.argmax(np.abs(np.fft.rfft(audio.samples[:48000]))) * 24000 / 48000
    assert peak == pytest.approx(440, abs=.5)


@pytest.mark.parametrize("start", [-1, float("nan"), float("inf"), 5])
def test_invalid_start(tmp_path, start):
    path = tmp_path / "silence.wav"
    sf.write(path, np.zeros(24000), 24000)
    with pytest.raises(ValueError):
        load_window(path, 24000, 120000, start)


@pytest.mark.parametrize("kind", ["empty", "nonfinite", "not_wav", "corrupt"])
def test_bad_audio(tmp_path, kind):
    path = tmp_path / "bad.wav"
    if kind == "corrupt":
        path.write_bytes(b"not a wave file")
    elif kind == "not_wav":
        sf.write(path, np.zeros(100), 24000, format="FLAC")
    else:
        sf.write(path, [] if kind == "empty" else [float("nan")], 24000, subtype="FLOAT")
    with pytest.raises((ValueError, sf.LibsndfileError)):
        load_window(path, 24000, 120000)


@pytest.mark.parametrize("rate,requested", [(2000, .00049), (44100, .317), (24000, 1.0)])
def test_offset_metadata(tmp_path, rate, requested):
    path = tmp_path / "offset.wav"
    data = .25 * np.sin(2 * np.pi * 180 * np.arange(7 * rate) / rate)
    sf.write(path, data, rate, subtype="FLOAT")
    audio = load_window(path, 24000, 120000, requested)
    frame = int(requested * rate)
    assert audio.requested_start_seconds == requested
    assert audio.source_start_frame == frame
    assert audio.start_seconds == frame / rate
    assert audio.metadata()["requested_start_seconds"] == requested
    # Metadata fixes must not move the decoded samples.
    from whalesong_ml.audio import prepare_samples
    with sf.SoundFile(path) as source:
        source.seek(frame)
        decoded = source.read(5 * rate, dtype="float64")
    expected, _ = prepare_samples(decoded, rate, 24000, 120000)
    np.testing.assert_array_equal(audio.samples, expected)
