// Standalone ES module: no decoding, playback, DOM lookup, or p5 globals.

/** In-place radix-2 FFT. Inputs must have the same power-of-two length. */
function fft(real, imaginary) {
  const size = real.length;
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imaginary[i], imaginary[j]] = [imaginary[j], imaginary[i]];
    }
  }

  for (let length = 2; length <= size; length *= 2) {
    const angle = -2 * Math.PI / length;
    const stepReal = Math.cos(angle);
    const stepImaginary = Math.sin(angle);
    for (let start = 0; start < size; start += length) {
      let twiddleReal = 1;
      let twiddleImaginary = 0;
      for (let offset = 0; offset < length / 2; offset++) {
        const even = start + offset;
        const odd = even + length / 2;
        const oddReal = real[odd] * twiddleReal - imaginary[odd] * twiddleImaginary;
        const oddImaginary = real[odd] * twiddleImaginary + imaginary[odd] * twiddleReal;
        real[odd] = real[even] - oddReal;
        imaginary[odd] = imaginary[even] - oddImaginary;
        real[even] += oddReal;
        imaginary[even] += oddImaginary;
        const nextReal = twiddleReal * stepReal - twiddleImaginary * stepImaginary;
        twiddleImaginary = twiddleReal * stepImaginary + twiddleImaginary * stepReal;
        twiddleReal = nextReal;
      }
    }
  }
}

/**
 * Hann-windowed STFT of a decoded AudioBuffer; defaults to channel 0, without mixing.
 * Frame-major amplitudes use dB relative to a full-scale, bin-centered sine,
 * not calibrated sound pressure; silence is floored at -120 dB.
 * Long recordings use a larger hop to bound work/storage and may miss brief events.
 */
export function computeSpectrogram(audioBuffer, {
  fftSize = 2048,
  hopSize = fftSize / 4,
  maxFrames = 2048,
  channel = 0,
} = {}) {
  if (!audioBuffer || typeof audioBuffer.getChannelData !== "function" ||
      !Number.isInteger(audioBuffer.length) || audioBuffer.length < 1 ||
      !Number.isFinite(audioBuffer.sampleRate) || audioBuffer.sampleRate <= 0) {
    throw new TypeError("Expected a non-empty decoded AudioBuffer.");
  }
  if (!Number.isInteger(fftSize) || fftSize < 32 || fftSize > 8192 ||
      (fftSize & (fftSize - 1)) !== 0) {
    throw new RangeError("fftSize must be a power of two between 32 and 8192.");
  }
  if (!Number.isSafeInteger(hopSize) || hopSize < 1 ||
      !Number.isInteger(maxFrames) || maxFrames < 1 || maxFrames > 8192) {
    throw new RangeError("hopSize must be positive; maxFrames must be between 1 and 8192.");
  }
  if (!Number.isInteger(channel) || channel < 0 || channel >= audioBuffer.numberOfChannels) {
    throw new RangeError("channel must identify an existing audio channel.");
  }

  const samples = audioBuffer.getChannelData(channel);
  const effectiveHop = Math.max(hopSize, Math.ceil(samples.length / maxFrames));
  const frameCount = Math.ceil(samples.length / effectiveHop);
  const binCount = fftSize / 2 + 1;
  if (frameCount * binCount > 16 * 1024 * 1024) {
    throw new RangeError("Spectrogram exceeds the 64 MiB data limit; reduce fftSize or maxFrames.");
  }

  const decibels = new Float32Array(frameCount * binCount);
  const window = new Float64Array(fftSize);
  const real = new Float64Array(fftSize);
  const imaginary = new Float64Array(fftSize);
  let windowSum = 0;
  for (let i = 0; i < fftSize; i++) {
    window[i] = 0.5 * (1 - Math.cos(2 * Math.PI * i / fftSize));
    windowSum += window[i];
  }

  for (let frame = 0; frame < frameCount; frame++) {
    // Center each window at frame * hop; zero-pad recording boundaries.
    const start = frame * effectiveHop - fftSize / 2;
    for (let i = 0; i < fftSize; i++) {
      const index = start + i;
      real[i] = (index >= 0 && index < samples.length ? samples[index] : 0) * window[i];
    }
    imaginary.fill(0);
    fft(real, imaginary);
    for (let bin = 0; bin < binCount; bin++) {
      const scale = bin === 0 || bin === binCount - 1 ? 1 : 2;
      const amplitude = scale * Math.hypot(real[bin], imaginary[bin]) / windowSum;
      decibels[frame * binCount + bin] = 20 * Math.log10(Math.max(amplitude, 1e-6));
    }
  }

  return {
    decibels,
    frameCount,
    binCount,
    fftSize,
    hopSize: effectiveHop,
    sampleRate: audioBuffer.sampleRate,
    duration: samples.length / audioBuffer.sampleRate,
    channel,
  };
}

// Preserve the public entry point used by the application.
export { estimateMaxFrequency } from "./frequency-range.js";
export { renderSpectrogram, disposeSpectrogram } from "./spectrogram-renderer.js?v=analysis-layout-2";
