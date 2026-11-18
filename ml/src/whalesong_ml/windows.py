"""Lazy, sample-indexed audio preparation. Does not run or import the model."""

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path

import numpy as np
import soundfile as sf

from .audio import prepare_samples, resolve_channel, select_samples, validate_channel_options

SAMPLE_RATE = 24000
CONTEXT_SAMPLES = 120000


def hop_samples(seconds):
    """Use whole samples so window timestamps don't drift."""
    try:
        value = Decimal(str(seconds)) * SAMPLE_RATE
        if not value.is_finite() or not 0 < value <= CONTEXT_SAMPLES or value != value.to_integral_value():
            raise ValueError
        return int(value)
    except (InvalidOperation, ValueError):
        raise ValueError("Hop must be positive, at most 5 seconds, and an exact number of 24 kHz samples") from None


@dataclass(frozen=True)
class AudioWindow:
    samples: np.ndarray
    metadata: dict


class WindowReader:
    """Single-use context-managed iterator; always use ``with WindowReader(...)``.

    Resample each context on its own to match single-window edge samples.
    Keep one source context; callers should avoid saving every output window.
    """

    def __init__(self, path, *, hop_seconds=1, channel=None, downmix=None,
                 block_frames=65536, recording_id=None):
        self.path = Path(path)
        self.hop = hop_samples(hop_seconds)
        validate_channel_options(channel, downmix)
        if isinstance(block_frames, bool) or not isinstance(block_frames, int) or block_frames <= 0:
            raise ValueError("block_frames must be a positive integer")
        self.channel, self.downmix = channel, downmix
        self.block_frames = block_frames
        self.recording_id = recording_id or self.path.name
        self._source = None
        self._entered = False
        self._buffer = np.empty(0, dtype=np.float64)
        self._buffer_start = 0
        self._read_end = 0
        self._index = 0
        self.prepared_frames = 0
        self.complete = False
        self.status = "not_started"
        self.peak_buffer_frames = 0
        self.provenance = {}

    @property
    def closed(self):
        return self._source is None or self._source.closed

    def __enter__(self):
        if self._entered:
            raise RuntimeError("WindowReader is single-use")
        self._entered = True
        try:
            self._source = sf.SoundFile(self.path)
            if self._source.format not in {"WAV", "WAVEX", "RF64"}:
                raise ValueError("Only WAV audio is supported")
            self.source_rate = self._source.samplerate
            self.source_channels = self._source.channels
            self.total_frames = len(self._source)
            if not self.total_frames:
                raise ValueError("WAV is empty")
            if self.hop * self.source_rate < SAMPLE_RATE:
                raise ValueError("Hop must span at least one source sample")
            self.channel = resolve_channel(self.source_channels, channel=self.channel, downmix=self.downmix)
            self.status = "preparing"
            return self
        except BaseException:
            self.status = "failed"
            self.close()
            raise

    def __exit__(self, exc_type, exc, traceback):
        self.close()

    def close(self):
        if self._source is not None:
            self._source.close()
        self._buffer = np.empty(0, dtype=np.float64)
        if self.status == "preparing":
            self.status = "stopped_early"

    def __iter__(self):
        if not self._entered:
            raise RuntimeError("Use 'with WindowReader(...) as windows' to guarantee file cleanup")
        return self

    def __next__(self):
        if not self._entered:
            raise RuntimeError("Use 'with WindowReader(...) as windows' to guarantee file cleanup")
        if self.closed:
            raise StopIteration
        try:
            return self._next_window()
        except BaseException:
            self.status = "failed"
            self.close()
            raise

    def _next_window(self):
        grid_start = self._index * self.hop
        start = grid_start * self.source_rate // SAMPLE_RATE
        end = min(start + 5 * self.source_rate, self.total_frames)
        # Keep the overlap for the next window.
        self._buffer = self._buffer[start - self._buffer_start:].copy()
        self._buffer_start = start
        while self._read_end < end:
            count = min(self.block_frames, end - self._read_end)
            frames = self._source.read(count, dtype="float64", always_2d=True)
            if len(frames) != count:
                raise ValueError(f"Unexpected short WAV read at source frame {self._read_end}")
            selected = select_samples(frames, self.channel, self.downmix)
            if not np.isfinite(selected).all():
                raise ValueError(f"WAV contains nonfinite samples near source frame {self._read_end}")
            self._buffer = np.concatenate((self._buffer, selected))
            self._read_end += count
        self.peak_buffer_frames = max(self.peak_buffer_frames, len(self._buffer))
        samples, valid = prepare_samples(self._buffer, self.source_rate, SAMPLE_RATE, CONTEXT_SAMPLES)
        metadata = {
            **self.provenance,
            "recording_id": self.recording_id, "window_index": self._index,
            "grid_start_sample": grid_start, "nominal_start_seconds": grid_start / SAMPLE_RATE,
            "source_start_frame": start, "source_end_frame": end,
            "start_seconds": start / self.source_rate, "audio_end_seconds": end / self.source_rate,
            "window_end_seconds": start / self.source_rate + 5,
            "source_sample_rate": self.source_rate, "source_channels": self.source_channels,
            "target_sample_rate": SAMPLE_RATE, "source_frames": end - start,
            "valid_samples": valid, "padded_samples": CONTEXT_SAMPLES - valid,
            "channel_policy": "mean" if self.downmix == "mean" else "select",
            "selected_channel": self.channel, "coverage_kind": "prepared_audio",
        }
        self._index += 1
        self.prepared_frames = end  # Union is contiguous because hop <= context.
        if end == self.total_frames:
            self.complete = True
            self.status = "complete"
            self.close()  # The caller might never request another window.
        return AudioWindow(samples, metadata)

    def coverage(self):
        """Successfully prepared union [0, prepared_frames); never inference coverage."""
        return {
            "recording_id": self.recording_id, "coverage_kind": "prepared_audio",
            "status": self.status, "complete": self.complete, "windows_prepared": self._index,
            "source_start_frame": 0, "source_end_frame": self.prepared_frames,
            "prepared_seconds": self.prepared_frames / self.source_rate if self._entered and hasattr(self, "source_rate") else 0,
            "total_source_frames": getattr(self, "total_frames", None),
            "source_sample_rate": getattr(self, "source_rate", None),
            "inference_performed": False,
        }
