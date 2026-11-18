"""
Reference:
https://medium.com/@joshiprerak123/transform-your-audio-denoise-and-enqqqqqqqqqqqqqqqqqqq`hance-sound-quality-with-python-using-pedalboard-24da7c1df042

This python file will preprocess the audio and perform:
1. noise reductio2

This will clean and prepare the uploaded whale song for analysis
"""

import os
import sys
import datetime
import pathlib
from scipy.io import wavfile
import noisereduce as nr

import numpy as np

# returns true if sound file is stereo (2 channels, LR) or false otherwise (1 channel)
def is_stereo(data):
    return data.ndim == 2


def to_float(data):
    if data.dtype == np.uint8:
        return (data.astype(np.float32) - 128) / 128
    if np.issubdtype(data.dtype, np.integer):
        return data.astype(np.float32) / (np.iinfo(data.dtype).max + 1)
    return data.astype(np.float32)


def from_float(data, dtype):
    data = np.nan_to_num(data)
    data = np.clip(data, -1.0, 1.0)
    if dtype == np.uint8:
        return np.round(data * 127 + 128).astype(np.uint8)
    if np.issubdtype(dtype, np.integer):
        biggest = np.iinfo(dtype).max
        return np.round(data * biggest).astype(dtype)
    return data.astype(dtype)


def denoise_audio(data, rate):
    original_type = data.dtype
    floats = to_float(data)

    if is_stereo(floats):
        channels = []
        for i in range(floats.shape[1]):
            channels.append(nr.reduce_noise(y=floats[:, i], sr=rate))
        cleaned = np.stack(channels, axis=1)
    else:
        cleaned = nr.reduce_noise(y=floats, sr=rate)

    return from_float(cleaned, original_type)


if __name__ == "__main__":
    # expecting these args
    # preprocessor.py <audio_file> <audio_id> where
    # <audio_file> is some audio file and
    # <audio_id> is the id we gave it in the sql server
    # returns string uploads/yyyy/mm/dd/id_cleaned.wav

    # cd src/main/python && source venv/bin/activate && python3 preprocessor.py /uploads/2026/10/04/ 248d29b3-f033-4794-bb6b-ded8e0e4234d.wav && cd ../../../

    argv = sys.argv

    if len(argv) != 3:
        print("preprocessor.py <path_to_audio_file> <audio_file_name>", file=sys.stderr)
        sys.exit(1)

    filepath, filename = argv[1], argv[2]

    if not filename.endswith(".wav"):
        print("Error: Unsupported file type", file=sys.stderr)
        sys.exit(1)

    print("filepath sound is:", filepath)

    filename_stripped_ext = os.path.splitext(filename)[0]

    filename_cleaned = f"{filename_stripped_ext}_cleaned.wav"

    print(filename, "->", filename_cleaned)
    print(pathlib.Path(__file__).parent.resolve())


    # Create paths if not created
    pathlib.Path(filepath).mkdir(parents=True, exist_ok=True)

    # can reduce noise using
    # https://github.com/timsainb/noisereduce

    print("Reading wavfile")

    try:
        rate, data = wavfile.read(filepath + filename)
    except ValueError as e:
        print("wav file Could not be read:", e, file=sys.stderr)
        sys.exit(1)

    cleaned = denoise_audio(data, rate)
    wavfile.write(filepath + filename_cleaned, rate, cleaned)
    print("Success!")
    sys.exit(0)

    if is_stereo(data):
        # noise reduction
        print("Noise reduction -- Stereo audio")
        # http://reddit.com/r/learnpython/comments/vdiygr/commas_in_slicing_ex_22/
        # https://github.com/timsainb/noisereduce/issues/57

        # load data
        data1 = data[:,0]
        data2 = data[0:,1]
        # perform noise reduction
        reduced_noise1 = nr.reduce_noise(y=data1, sr=rate)
        reduced_noise2 = nr.reduce_noise(y=data2, sr=rate)
        reduced_noise = np.stack((reduced_noise1, reduced_noise2), axis=1)
        wavfile.write(filepath+filename_cleaned, rate, reduced_noise)
    else:
        print("Noise reduction -- Mono audio")
        reduced_noise = nr.reduce_noise(y=data, sr=rate)
        wavfile.write(filepath+filename_cleaned, rate, reduced_noise)

    # # Print path to cleaned file
    print("Success!")

