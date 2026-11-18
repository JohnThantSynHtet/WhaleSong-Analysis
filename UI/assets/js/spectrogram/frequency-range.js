const automaticRanges = new WeakMap();
const AUTO_RANGE_CEILINGS_HZ = [1000, 2000, 4000, 6000, 12000];
const AUTO_RANGE_FALLBACK_HZ = 6000;
const AUTO_RANGE_NOISE_MARGIN_DB = 12;
const AUTO_RANGE_MIN_LEVEL_DB = -72;

/** Estimate a display ceiling in Hz using local noise contrast and persistent energy. */
export function estimateMaxFrequency(spectrogram) {
  if (automaticRanges.has(spectrogram)) return automaticRanges.get(spectrogram);
  if (!spectrogram || !spectrogram.decibels ||
      !Number.isInteger(spectrogram.frameCount) || spectrogram.frameCount < 1 ||
      !Number.isInteger(spectrogram.binCount) || spectrogram.binCount < 2 ||
      !Number.isInteger(spectrogram.fftSize) || spectrogram.fftSize < 2 ||
      !Number.isFinite(spectrogram.sampleRate) || spectrogram.sampleRate <= 0) {
    throw new TypeError("Expected computed spectrogram data with frequency metadata.");
  }
  const { decibels, frameCount, binCount, sampleRate, fftSize } = spectrogram;
  const nyquist = sampleRate / 2;
  const highestBin = Math.min(binCount - 1, Math.floor(nyquist * fftSize / sampleRate));
  const rowWidth = highestBin + 1;
  const aboveNoise = new Uint8Array(frameCount * rowWidth);
  const backgroundOffsets = [-8, -6, -4, 4, 6, 8];

  // Nearby bins outside the main lobe help distinguish narrow bands from broadband noise.
  for (let frame = 0; frame < frameCount; frame++) {
    const inputRow = frame * binCount;
    const outputRow = frame * rowWidth;
    for (let bin = 1; bin <= highestBin; bin++) {
      const level = decibels[inputRow + bin];
      if (!Number.isFinite(level) || level < AUTO_RANGE_MIN_LEVEL_DB) continue;
      let background = 0;
      let neighbors = 0;
      for (const offset of backgroundOffsets) {
        const nearbyBin = bin + offset;
        if (nearbyBin >= 1 && nearbyBin <= highestBin) {
          const nearbyLevel = decibels[inputRow + nearbyBin];
          if (Number.isFinite(nearbyLevel)) {
            background += nearbyLevel;
            neighbors++;
          }
        }
      }
      if (neighbors > 0 && level - background / neighbors >= AUTO_RANGE_NOISE_MARGIN_DB) {
        aboveNoise[outputRow + bin] = 1;
      }
    }
  }

  const hasEnergyNearBin = (frame, bin) => {
    const row = frame * rowWidth;
    return aboveNoise[row + bin - 1] || aboveNoise[row + bin] || aboveNoise[row + bin + 1];
  };

  const supportedFrames = new Uint16Array(rowWidth);
  const consecutiveFrames = new Uint16Array(rowWidth);
  let highestSupportedBin = 0;
  const requiredFrames = Math.max(3, Math.ceil(frameCount * 0.05));
  // A candidate needs an adjacent frequency bin in the current frame, plus
  // energy in both neighboring frames. Three consecutive qualifying centers
  // therefore span at least five source frames; total support must also pass
  // requiredFrames. These are analyzed frames, not a fixed duration.
  for (let frame = 1; frame < frameCount - 1; frame++) {
    const row = frame * rowWidth;
    for (let bin = 2; bin < highestBin; bin++) {
      const hasAdjacentBin = aboveNoise[row + bin - 1] || aboveNoise[row + bin + 1];
      if (aboveNoise[row + bin] && hasAdjacentBin &&
          hasEnergyNearBin(frame - 1, bin) && hasEnergyNearBin(frame + 1, bin)) {
        supportedFrames[bin]++;
        consecutiveFrames[bin]++;
        if (consecutiveFrames[bin] >= 3 && supportedFrames[bin] >= requiredFrames) {
          highestSupportedBin = Math.max(highestSupportedBin, bin);
        }
      } else {
        consecutiveFrames[bin] = 0;
      }
    }
  }

  let ceiling = Math.min(AUTO_RANGE_FALLBACK_HZ, nyquist);
  if (highestSupportedBin > 0) {
    const target = Math.min(nyquist, highestSupportedBin * sampleRate / fftSize * 1.1);
    ceiling = [...AUTO_RANGE_CEILINGS_HZ, nyquist]
      .find(value => value >= target && value <= nyquist);
  }
  automaticRanges.set(spectrogram, ceiling);
  return ceiling;
}
