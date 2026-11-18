import os
import subprocess
import sys

import numpy as np
from scipy.io import wavfile

PYTHON_FOLDER = os.path.join(os.path.dirname(__file__), "..", "..", "main", "python")
sys.path.insert(0, os.path.abspath(PYTHON_FOLDER))

import preprocessor

RATE = 44100


def make_sound(channels, dtype, seconds=1):
    rng = np.random.default_rng(0)
    t = np.arange(RATE * seconds) / RATE
    tone = 0.5 * np.sin(2 * np.pi * 440 * t)
    noise = 0.05 * rng.standard_normal(len(t))
    sound = tone + noise
    if channels == 2:
        sound = np.stack([sound, 0.8 * tone + 0.05 * rng.standard_normal(len(t))], axis=1)
    if dtype == "int16":
        return (sound * 32767).astype(np.int16)
    if dtype == "uint8":
        return (sound * 127 + 128).astype(np.uint8)
    return sound.astype(np.float32)


def loudness(data):
    return float(np.sqrt(np.mean(preprocessor.to_float(data) ** 2)))


def test_is_stereo_true_for_two_channels():
    assert preprocessor.is_stereo(np.zeros((100, 2)))


def test_is_stereo_false_for_mono():
    assert not preprocessor.is_stereo(np.zeros(100))


def test_to_float_int16_is_between_minus1_and_1():
    data = np.array([-32768, 0, 32767], dtype=np.int16)
    result = preprocessor.to_float(data)
    assert result.min() >= -1.0 and result.max() <= 1.0


def test_to_float_uint8_silence_is_zero():
    data = np.array([128, 128], dtype=np.uint8)
    assert np.allclose(preprocessor.to_float(data), 0)


def test_from_float_clips_loud_values():
    result = preprocessor.from_float(np.array([5.0, -5.0]), np.dtype(np.int16))
    assert result[0] == 32767 and result[1] == -32767


def test_round_trip_int16_is_close():
    data = np.array([-20000, -1, 0, 1, 20000], dtype=np.int16)
    back = preprocessor.from_float(preprocessor.to_float(data), data.dtype)
    assert np.max(np.abs(back.astype(int) - data.astype(int))) <= 1


def test_from_float_turns_nan_into_silence():
    result = preprocessor.from_float(np.array([np.nan, 0.5]), np.dtype(np.int16))
    assert result[0] == 0


TYPES = ["int16", "float32", "uint8"]


def test_mono_keeps_shape_and_type():
    for dtype in TYPES:
        data = make_sound(1, dtype)
        result = preprocessor.denoise_audio(data, RATE)
        assert result.shape == data.shape
        assert result.dtype == data.dtype


def test_stereo_keeps_two_channels_and_length():
    for dtype in TYPES:
        data = make_sound(2, dtype)
        result = preprocessor.denoise_audio(data, RATE)
        assert result.shape == data.shape
        assert result.dtype == data.dtype


def test_stereo_is_not_louder_than_input():
    for dtype in TYPES:
        data = make_sound(2, dtype)
        result = preprocessor.denoise_audio(data, RATE)
        assert loudness(result) <= loudness(data) * 1.05


def test_stereo_does_not_clip():
    for dtype in TYPES:
        data = make_sound(2, dtype)
        result = preprocessor.denoise_audio(data, RATE)
        assert np.max(np.abs(preprocessor.to_float(result))) < 1.0


def test_stereo_channels_are_cleaned_separately():
    data = make_sound(2, "int16")
    data[:, 1] = 0
    result = preprocessor.denoise_audio(data, RATE)
    assert loudness(result[:, 1]) < 0.001
    assert loudness(result[:, 0]) > 0


def test_old_code_makes_uint8_loud_new_code_does_not():
    import noisereduce as nr
    data = make_sound(2, "uint8")
    old = np.stack([nr.reduce_noise(y=data[:, 0], sr=RATE),
                    nr.reduce_noise(y=data[:, 1], sr=RATE)], axis=1)
    new = preprocessor.denoise_audio(data, RATE)
    assert loudness(old) > loudness(data)
    assert loudness(new) <= loudness(data)


def run_script(folder, name):
    script = os.path.join(PYTHON_FOLDER, "preprocessor.py")
    return subprocess.run([sys.executable, script, str(folder) + "/", name],
                          capture_output=True, text=True)


def test_script_makes_cleaned_file_for_stereo(tmp_path):
    wavfile.write(str(tmp_path / "a.wav"), RATE, make_sound(2, "int16"))
    result = run_script(tmp_path, "a.wav")
    assert result.returncode == 0
    _, cleaned = wavfile.read(str(tmp_path / "a_cleaned.wav"))
    assert cleaned.shape == (RATE, 2)


def test_script_makes_cleaned_file_for_mono(tmp_path):
    wavfile.write(str(tmp_path / "m.wav"), RATE, make_sound(1, "int16"))
    assert run_script(tmp_path, "m.wav").returncode == 0
    assert (tmp_path / "m_cleaned.wav").exists()


def test_script_rejects_non_wav(tmp_path):
    result = run_script(tmp_path, "song.mp3")
    assert result.returncode == 1
    assert "Unsupported" in result.stderr


def test_script_wrong_number_of_arguments():
    script = os.path.join(PYTHON_FOLDER, "preprocessor.py")
    result = subprocess.run([sys.executable, script], capture_output=True, text=True)
    assert result.returncode == 1


def test_script_name_with_wav_inside_is_kept(tmp_path):
    wavfile.write(str(tmp_path / "rawav.wav"), RATE, make_sound(1, "int16"))
    assert run_script(tmp_path, "rawav.wav").returncode == 0
    assert (tmp_path / "rawav_cleaned.wav").exists()


def test_script_garbage_wav_fails_cleanly(tmp_path):
    (tmp_path / "bad.wav").write_bytes(b"not a wav")
    result = run_script(tmp_path, "bad.wav")
    assert result.returncode == 1


def test_script_uses_new_fix_for_8bit_stereo(tmp_path):
    data = make_sound(2, "uint8")
    wavfile.write(str(tmp_path / "e.wav"), RATE, data)
    assert run_script(tmp_path, "e.wav").returncode == 0
    _, cleaned = wavfile.read(str(tmp_path / "e_cleaned.wav"))
    assert loudness(cleaned) <= loudness(data)
