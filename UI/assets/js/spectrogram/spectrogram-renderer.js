import { estimateMaxFrequency } from "./frequency-range.js";

// Weak signals start navy; stronger signals progress through cool to warm colors.
const COLOR_STOPS = [
  [4, 13, 31], [10, 35, 91], [47, 35, 132], [133, 35, 151],
  [215, 42, 108], [244, 75, 48], [255, 157, 46], [255, 242, 164],
];

function makePalette() {
  const palette = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const position = i / 255 * (COLOR_STOPS.length - 1);
    const lower = Math.min(Math.floor(position), COLOR_STOPS.length - 2);
    const fraction = position - lower;
    for (let component = 0; component < 3; component++) {
      palette[i * 3 + component] = COLOR_STOPS[lower][component] * (1 - fraction) +
        COLOR_STOPS[lower + 1][component] * fraction;
    }
  }
  return palette;
}

const PALETTE = makePalette();

// One retained result per canvas allows display-only redraws on resize.
const renderStates = new WeakMap();

function tickValues(maximum, targetCount) {
  const roughStep = maximum / Math.max(1, targetCount);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = [1, 2, 2.5, 5, 10].find(value => value * magnitude >= roughStep) * magnitude;
  const values = [];
  for (let i = 0; i * step <= maximum + step * 1e-9; i++) values.push(i * step);
  return { values, step };
}

function formatTick(value, step) {
  let decimals = 0;
  while (decimals < 6 && Math.abs(step - Number(step.toFixed(decimals))) > step * 1e-8) decimals++;
  return Number(value.toFixed(decimals)).toString();
}

function displaySize(canvas, options) {
  const width = options.width ?? Math.max(240, Math.min(4096,
    Math.floor(canvas.parentElement?.clientWidth || canvas.clientWidth || 900)));
  const height = options.height ?? Math.max(320, Math.min(480, Math.round(width * 0.52)));
  const pixelRatio = options.pixelRatio ?? Math.min(2, canvas.ownerDocument?.defaultView?.devicePixelRatio || 1);
  return { width, height, pixelRatio };
}

function watchSize(canvas, state) {
  const view = canvas.ownerDocument?.defaultView;
  if (!view || !canvas.parentElement) return;
  const redraw = () => {
    if (state.pending) return;
    state.pending = view.requestAnimationFrame(() => {
      state.pending = null;
      if (!canvas.isConnected) {
        disposeSpectrogram(canvas);
        return;
      }
      const next = displaySize(canvas, state.options);
      if (next.width !== state.size.width || next.height !== state.size.height ||
          next.pixelRatio !== state.size.pixelRatio) {
        renderSpectrogram(canvas, state.spectrogram, state.options);
      }
    });
  };
  if (view.ResizeObserver) {
    state.observer = new view.ResizeObserver(redraw);
    state.observer.observe(canvas.parentElement);
  }
  // Resize also covers device-pixel-ratio changes when moving between displays.
  view.addEventListener("resize", redraw);
  state.cleanup = () => {
    state.observer?.disconnect();
    view.removeEventListener("resize", redraw);
    if (state.pending != null) view.cancelAnimationFrame(state.pending);
  };
}

/** Release resize listeners and retained data when the canvas is retired. */
export function disposeSpectrogram(canvas) {
  const state = renderStates.get(canvas);
  if (!state) return;
  state.cleanup?.();
  renderStates.delete(canvas);
}

/**
 * Render retained FFT data; resize redraws never recompute audio.
 * maxFrequency: Hz, "full", or "auto" (default; fallback min(6 kHz, Nyquist)).
 * Defaults to -100..-20 dB relative amplitude. Width/height are CSS pixels;
 * pixelRatio (1–3) sets backing resolution. Omitted width follows the container.
 */
export function renderSpectrogram(canvas, spectrogram, options = {}) {
  const { width, height, pixelRatio } = displaySize(canvas, options);
  const { minDecibels = -100, maxDecibels = -20 } = options;
  const nyquist = spectrogram.sampleRate / 2;
  let maxFrequency;
  if (options.maxFrequency === "full") {
    maxFrequency = nyquist;
  } else if (options.maxFrequency == null || options.maxFrequency === "auto") {
    maxFrequency = estimateMaxFrequency(spectrogram);
  } else {
    maxFrequency = options.maxFrequency;
  }
  if (!Number.isInteger(width) || width < 240 || width > 4096 ||
      !Number.isInteger(height) || height < 180 || height > 2160) {
    throw new RangeError("Canvas dimensions must be 240–4096 by 180–2160 pixels.");
  }
  if (!Number.isFinite(minDecibels) || !Number.isFinite(maxDecibels) || minDecibels >= maxDecibels) {
    throw new RangeError("The dB range must be finite and increasing.");
  }
  if (!Number.isFinite(pixelRatio) || pixelRatio < 1 || pixelRatio > 3) {
    throw new RangeError("pixelRatio must be between 1 and 3.");
  }
  if (!Number.isFinite(maxFrequency) || maxFrequency <= 0 || maxFrequency > spectrogram.sampleRate / 2) {
    throw new RangeError("maxFrequency must be positive and at most the Nyquist frequency.");
  }
  const context = canvas.getContext("2d");
  if (!context) throw new Error("A Canvas 2D context is required.");
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  const scaleX = canvas.width / width;
  const scaleY = canvas.height / height;
  context.setTransform(scaleX, 0, 0, scaleY, 0, 0);

  const style = canvas.ownerDocument?.defaultView?.getComputedStyle?.(canvas);
  // CSS can size the container fractionally or below the canvas's minimum width.
  // Convert its shared gutters to drawing coordinates so both plots still align.
  const displayedWidth = canvas.parentElement?.getBoundingClientRect?.().width || width;
  const gutterScale = width / displayedWidth;
  const left = (parseFloat(style?.getPropertyValue("--plot-gutter-left")) || 56) * gutterScale;
  const right = (parseFloat(style?.getPropertyValue("--plot-gutter-right")) || 80) * gutterScale;
  const top = 34;
  const plotWidth = width - left - right;
  const plotHeight = height - top - 52;
  // Percentages follow the displayed canvas size, including high-DPI scaling.
  const overlayStyle = canvas.parentElement?.style;
  overlayStyle?.setProperty("--plot-left", left / width * 100 + "%");
  overlayStyle?.setProperty("--plot-top", top / height * 100 + "%");
  overlayStyle?.setProperty("--plot-width", plotWidth / width * 100 + "%");
  overlayStyle?.setProperty("--plot-height", plotHeight / height * 100 + "%");
  const layout = { left, top, plotWidth, plotHeight, scaleX, scaleY };
  const pixels = makeHeatmap(context, spectrogram, layout, maxFrequency, minDecibels, maxDecibels);

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  // putImageData uses physical pixels and ignores the context transform.
  context.putImageData(pixels, Math.round(left * scaleX), Math.round(top * scaleY));
  drawAxes(context, layout, spectrogram.duration, maxFrequency);
  drawLegend(context, layout, minDecibels, maxDecibels);

  let state = renderStates.get(canvas);
  if (!state) {
    state = {};
    renderStates.set(canvas, state);
    watchSize(canvas, state);
  }
  state.spectrogram = spectrogram;
  state.options = { ...options };
  state.size = { width, height, pixelRatio };
}

function makeHeatmap(context, spectrogram, layout, maxFrequency, minDecibels, maxDecibels) {
  const { plotWidth, plotHeight, scaleX, scaleY } = layout;
  const imageWidth = Math.max(1, Math.round(plotWidth * scaleX));
  const imageHeight = Math.max(1, Math.round(plotHeight * scaleY));
  const pixels = context.createImageData(imageWidth, imageHeight);
  const { decibels, frameCount, binCount, sampleRate, fftSize, hopSize, duration } = spectrogram;
  const highestBin = Math.min(binCount - 1, Math.floor(maxFrequency * fftSize / sampleRate));

  const column = new Float32Array(highestBin + 1);
  const framesAcrossTime = duration * sampleRate / hopSize;
  const binsAcrossFrequency = maxFrequency * fftSize / sampleRate;
  for (let x = 0; x < imageWidth; x++) {
    // Include every frame center covered by a pixel, not just one nearest frame.
    // If zoomed beyond the frame density, repeat the nearest available frame.
    const firstFrame = Math.min(frameCount - 1, Math.ceil(x / imageWidth * framesAcrossTime));
    const lastFrame = Math.min(frameCount - 1, Math.ceil((x + 1) / imageWidth * framesAcrossTime) - 1);
    column.fill(-Infinity);
    let startFrame = firstFrame;
    if (lastFrame < firstFrame) {
      const nearestFrame = Math.round((x + 0.5) / imageWidth * framesAcrossTime);
      startFrame = Math.min(frameCount - 1, nearestFrame);
    }
    const endFrame = Math.max(startFrame, lastFrame);
    for (let frame = startFrame; frame <= endFrame; frame++) {
      for (let bin = 0; bin <= highestBin; bin++) {
        column[bin] = Math.max(column[bin], decibels[frame * binCount + bin]);
      }
    }
    for (let y = 0; y < imageHeight; y++) {
      const lowerEdge = (imageHeight - y - 1) / imageHeight * binsAcrossFrequency;
      const upperEdge = (imageHeight - y) / imageHeight * binsAcrossFrequency;
      let low = Math.min(highestBin, Math.ceil(lowerEdge));
      let high = Math.min(highestBin, Math.ceil(upperEdge) - 1);
      if (y === 0) high = highestBin;
      if (high < low) low = high = Math.min(highestBin, Math.round((lowerEdge + upperEdge) / 2));
      let level = -Infinity;
      for (let bin = low; bin <= high; bin++) {
        level = Math.max(level, column[bin]);
      }
      const relativeLevel = (level - minDecibels) / (maxDecibels - minDecibels);
      const clampedLevel = Math.max(0, Math.min(1, relativeLevel));
      const colorIndex = Math.round(clampedLevel * 255);
      const offset = (y * imageWidth + x) * 4;
      pixels.data[offset] = PALETTE[colorIndex * 3];
      pixels.data[offset + 1] = PALETTE[colorIndex * 3 + 1];
      pixels.data[offset + 2] = PALETTE[colorIndex * 3 + 2];
      pixels.data[offset + 3] = 255;
    }
  }

  return pixels;
}

function drawAxes(context, layout, duration, maxFrequency) {
  const { left, top, plotWidth, plotHeight } = layout;
  context.font = "12px Arial, sans-serif";
  context.textBaseline = "middle";
  const frequencyScale = maxFrequency >= 1000 ? 1000 : 1;
  const frequencyTicks = tickValues(maxFrequency / frequencyScale, Math.max(2, Math.floor(plotHeight / 55)));
  const timeTicks = tickValues(duration, Math.max(2, Math.floor(plotWidth / 85)));
  context.lineWidth = 1;
  context.strokeStyle = "rgba(190, 212, 240, 0.12)";
  context.beginPath();
  for (const value of frequencyTicks.values) {
    const y = top + plotHeight * (1 - value * frequencyScale / maxFrequency);
    context.moveTo(left, y);
    context.lineTo(left + plotWidth, y);
  }
  for (const value of timeTicks.values) {
    const x = left + plotWidth * value / duration;
    context.moveTo(x, top);
    context.lineTo(x, top + plotHeight);
  }
  context.stroke();
  context.strokeStyle = "#456078";
  context.strokeRect(left, top, plotWidth, plotHeight);
  context.fillStyle = "#1f2933";
  context.textAlign = "right";
  for (const value of frequencyTicks.values) {
    context.fillText(formatTick(value, frequencyTicks.step), left - 9, top + plotHeight * (1 - value * frequencyScale / maxFrequency));
  }
  context.textAlign = "center";
  for (const value of timeTicks.values) {
    context.fillText(formatTick(value, timeTicks.step), left + plotWidth * value / duration, top + plotHeight + 17);
  }
  context.fillText("Time (s)", left + plotWidth / 2, top + plotHeight + 36);
  context.textAlign = "left";
  context.fillText(`Frequency (${frequencyScale === 1000 ? "kHz" : "Hz"})`, left, 16);
}

function drawLegend(context, layout, minDecibels, maxDecibels) {
  const { left, top, plotWidth, plotHeight } = layout;
  const legendX = left + plotWidth + 14;
  const gradient = context.createLinearGradient(0, top + plotHeight, 0, top);
  COLOR_STOPS.forEach((color, index) => gradient.addColorStop(index / (COLOR_STOPS.length - 1), `rgb(${color.join(",")})`));
  context.fillStyle = gradient;
  context.fillRect(legendX, top, 10, plotHeight);
  context.strokeStyle = "#456078";
  context.strokeRect(legendX, top, 10, plotHeight);
  context.fillStyle = "#1f2933";
  context.textAlign = "left";
  for (let tick = 0; tick <= 4; tick++) {
    context.fillText(Number((minDecibels + (maxDecibels - minDecibels) * tick / 4).toFixed(1)).toString(),
      legendX + 15, top + plotHeight * (1 - tick / 4));
  }
  context.save();
  context.translate(legendX + 56, top + plotHeight / 2);
  context.rotate(-Math.PI / 2);
  context.textAlign = "center";
  context.fillText("Relative amplitude (dB)", 0, 0);
  context.restore();
}
