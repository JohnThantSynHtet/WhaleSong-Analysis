"""Prepare one WAV window for the model."""

from dataclasses import dataclass, fields
import math
from pathlib import Path

import numpy as np
import soundfile as sf
import soxr


@dataclass
class PreparedAudio:
    samples: np.ndarray
    source_sample_rate: int
    source_channels: int
    source_duration_seconds: float
    start_seconds: float
    valid_samples: int
    target_sample_rate: int
    padded_samples: int
    channel_policy: str
    selected_channel: int | None
    requested_start_seconds: float
    source_start_frame: int

    def metadata(self):
        return {field.name: getattr(self, field.name) for field in fields(self) if field.name != "samples"}


def load_window(path, sample_rate, context_samples, start_seconds=0.0, *, channel=None, downmix=None):
    """Read one channel (or explicit mean-downmix) and prepare a model context.

    Float64 decoding and resampling match the reference loader. Cast to
    float32 only after resampling; don't normalize the recording's gain.
    """
    if sample_rate <= 0 or context_samples <= 0:
        raise ValueError("Sample rate and context size must be positive")
    if not math.isfinite(start_seconds) or start_seconds < 0:
        raise ValueError("Start time must be finite and nonnegative")
    validate_channel_options(channel, downmix)
    path = Path(path)
    with sf.SoundFile(path) as source:
        if source.format not in {"WAV", "WAVEX", "RF64"}:
            raise ValueError("Only WAV audio is supported")
        source_rate, channels = source.samplerate, source.channels
        channel = resolve_channel(channels, channel=channel, downmix=downmix)
        duration = len(source) / source_rate
        start_frame = int(start_seconds * source_rate)
        if start_frame >= len(source):
            raise ValueError("WAV is empty or start time is outside the recording")
        source.seek(start_frame)
        count = int(context_samples / sample_rate * source_rate)
        frames = source.read(count, dtype="float64", always_2d=True)
        data = select_samples(frames, channel, downmix)
    samples, valid = prepare_samples(data, source_rate, sample_rate, context_samples)
    return PreparedAudio(samples, source_rate, channels, duration, start_frame / source_rate,
                         valid, sample_rate, context_samples - valid,
                         "mean" if downmix == "mean" else "select", channel,
                         start_seconds, start_frame)


def validate_channel_options(channel, downmix):
    """Validate explicit channel options without opening a recording."""
    if channel is not None and downmix is not None:
        raise ValueError("Choose either a channel index or downmix='mean', not both")
    if downmix is not None and downmix != "mean":
        raise ValueError("Only downmix='mean' is supported")
    if channel is not None and (isinstance(channel, bool) or
                                not isinstance(channel, (int, np.integer)) or channel < 0):
        raise ValueError("Channel index must be a nonnegative zero-based integer")


def resolve_channel(channels, *, channel=None, downmix=None):
    """Default mono to channel 0; require a choice for multichannel audio."""
    validate_channel_options(channel, downmix)
    if channel is None and downmix is None:
        if channels != 1:
            raise ValueError(f"WAV has {channels} channels; select a zero-based channel index or downmix='mean'")
        channel = 0
    if channel is not None:
        channel = int(channel)
        if channel >= channels:
            raise ValueError(f"Channel index {channel} is invalid for {channels} channel(s); valid indices: 0..{channels - 1}")
    return channel


def select_samples(frames, channel, downmix):
    """Select before resampling, without gain normalization."""
    return frames.mean(axis=1) if downmix == "mean" else frames[:, channel]


def prepare_samples(data, source_rate, sample_rate, context_samples):
    """Resample with SoXR HQ, fix the length, then pad as float32."""
    if not np.isfinite(data).all():
        raise ValueError("WAV contains nonfinite samples")
    if source_rate != sample_rate:
        expected = math.ceil(len(data) * sample_rate / source_rate)
        data = soxr.resample(data, source_rate, sample_rate, quality="HQ")
        # Match librosa's rounded-up output length.
        data = np.pad(data[:expected], (0, max(0, expected - len(data))))
    valid = min(len(data), context_samples)
    samples = np.pad(data[:valid], (0, context_samples - valid)).astype(np.float32)
    return samples, valid
