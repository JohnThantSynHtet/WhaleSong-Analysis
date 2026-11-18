import assert from "node:assert/strict";
import test from "node:test";
import { computeSpectrogram, estimateMaxFrequency, renderSpectrogram, disposeSpectrogram } from "../UI/assets/js/spectrogram/spectrogram.js";

function spectrum(sample, sampleRate = 48000) {
  const samples = Float32Array.from({ length: sampleRate }, (_, i) => sample(i, sampleRate));
  return computeSpectrogram({
    length: samples.length, sampleRate, numberOfChannels: 1,
    getChannelData: channel => { assert.equal(channel, 0); return samples; },
  });
}

function noise(seed, amplitude) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return amplitude * (2 * seed / 4294967296 - 1);
  };
}

function expectRange(t, result, expected) {
  const before = result.decibels.slice();
  const actual = estimateMaxFrequency(result);
  assert.equal(actual, expected);
  assert.ok(actual <= result.sampleRate / 2);
  assert.deepEqual(result.decibels, before, "Range estimation must not alter FFT data");
  t.diagnostic(`Display: 0–${actual} Hz`);
}

test("silence stays at -120 dB and uses 6 kHz fallback", t => {
  const result = spectrum(() => 0);
  assert.ok(result.decibels.length > 0);
  assert.ok(result.decibels.every(level => level === -120));
  expectRange(t, result, 6000);
});

test("broadband noise uses fallback at weak and strong levels", t => {
  for (const amplitude of [0.005, 0.5]) {
    for (const seed of [1, 42, 12345]) {
      expectRange(t, spectrum(noise(seed, amplitude)), 6000);
    }
  }
});

test("isolated high-frequency spike does not expand the display", t => {
  const result = spectrum(() => 0);
  result.decibels[20 * result.binCount + 900] = 0;
  expectRange(t, result, 6000);
});

for (const [frequency, ceiling] of [[500, 1000], [3200, 4000], [23500, 24000], [23900, 24000]]) {
  test(`sustained ${frequency} Hz tone selects ${ceiling} Hz`, t => {
    const result = spectrum((i, rate) => 0.8 * Math.sin(2 * Math.PI * frequency * i / rate));
    expectRange(t, result, ceiling);
  });
}

test("frequency and time support are both required", t => {
  const oneFrame = spectrum(() => 0);
  oneFrame.decibels[20 * oneFrame.binCount + 900] = 0;
  oneFrame.decibels[20 * oneFrame.binCount + 901] = 0;
  expectRange(t, oneFrame, 6000);
  const oneBin = spectrum(() => 0);
  for (let frame = 0; frame < oneBin.frameCount; frame++) oneBin.decibels[frame * oneBin.binCount + 900] = 0;
  expectRange(t, oneBin, 6000);
});

test("fallback respects low Nyquist", t => expectRange(t, spectrum(() => 0, 8000), 4000));

test("renderer preserves numeric overrides and full spectrum; omits channel label", () => {
  const result = spectrum((i, rate) => 0.8 * Math.sin(2 * Math.PI * 500 * i / rate));
  const labels = [];
  const context = canvasContext(labels);
  const canvas = { getContext: () => context };
  for (const [maxFrequency, expectedLabel] of [[2000, "2"], [12000, "12"], ["full", "20"], ["auto", "1"]]) {
    labels.length = 0;
    renderSpectrogram(canvas, result, { width: 600, height: 480, maxFrequency });
    assert.ok(labels.includes(expectedLabel));
    assert.ok(labels.every(label => !label.startsWith("Channel")));
  }
  assert.throws(() => renderSpectrogram(canvas, result, { maxFrequency: 25000 }), RangeError);
});

const SAMPLE_RATE = 48000;
const FFT_SIZE = 2048;
const TOLERANCE_HZ = SAMPLE_RATE / FFT_SIZE / 2;

function detectPeakFrequency(result, sampleCount) {
  const power = new Float64Array(result.binCount);
  let frames = 0;
  for (let frame = 0; frame < result.frameCount; frame++) {
    const center = frame * result.hopSize;
    // Exclude zero-padded boundary windows when measuring steady-state tones.
    if (center < result.fftSize / 2 || center + result.fftSize / 2 > sampleCount) continue;
    frames++;
    for (let bin = 0; bin < result.binCount; bin++) {
      power[bin] += 10 ** (result.decibels[frame * result.binCount + bin] / 10);
    }
  }
  assert.ok(frames > 0, "Must analyze at least one complete window");
  let peakBin = 0;
  for (let bin = 1; bin < power.length; bin++) {
    if (power[bin] > power[peakBin]) peakBin = bin;
  }
  return peakBin * result.sampleRate / result.fftSize;
}

for (const expectedHz of [1000, 200]) {
  test(`${expectedHz} Hz sine peaks within half an FFT bin`, (t) => {
    const result = spectrum((i, rate) => 0.8 * Math.sin(2 * Math.PI * expectedHz * i / rate));
    assert.ok(result.decibels.every(Number.isFinite), "All levels must be finite");
    const detectedHz = detectPeakFrequency(result, SAMPLE_RATE);
    const errorHz = Math.abs(detectedHz - expectedHz);
    t.diagnostic(`Expected: ${expectedHz} Hz; detected: ${detectedHz} Hz; absolute error: ${errorHz} Hz; tolerance: ${TOLERANCE_HZ} Hz`);
    assert.ok(errorHz <= TOLERANCE_HZ, `Peak error ${errorHz} Hz exceeds ${TOLERANCE_HZ} Hz`);
  });
}

test("xorshift broadband noise uses fallback", t => {
  let state = 0x6d2b79f5;
  expectRange(t, spectrum(() => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state / 0x80000000) * 0.2;
  }), 6000);
});

test("three qualifying centers require five source frames", t => {
  for (const count of [3, 4, 5]) {
    const result = spectrum(() => 0);
    // Keep the fixture short so the 5% support threshold is three centers.
    result.frameCount = 12;
    result.decibels = result.decibels.slice(0, 12 * result.binCount);
    for (let frame = 2; frame < 2 + count; frame++) {
      result.decibels[frame * result.binCount + 136] = -20;
      result.decibels[frame * result.binCount + 137] = -20;
    }
    expectRange(t, result, count === 5 ? 4000 : 6000);
  }
});

test("resize ownership is unique, disposable, and reusable", () => {
  let resize, pending, disconnected = 0, removed = 0, cancelled = 0, observers = 0;
  const view = {
    devicePixelRatio: 2,
    ResizeObserver: class {
      constructor() { observers++; }
      observe() {}
      disconnect() { disconnected++; }
    },
    addEventListener(type, callback) { assert.equal(type, "resize"); resize = callback; },
    removeEventListener(type, callback) { assert.equal(callback, resize); removed++; },
    requestAnimationFrame(callback) { pending = callback; return 1; },
    cancelAnimationFrame(id) { assert.equal(id, 1); pending = null; cancelled++; },
  };
  const context = canvasContext();
  const canvas = { getContext: () => context, ownerDocument: { defaultView: view },
    parentElement: { clientWidth: 300 }, isConnected: true };
  const result = spectrum(() => 0);
  renderSpectrogram(canvas, result);
  renderSpectrogram(canvas, result);
  assert.equal(observers, 1);
  assert.equal(canvas.width, 600);
  canvas.parentElement.clientWidth = 400;
  resize(); pending();
  assert.equal(canvas.width, 800);
  resize();
  disposeSpectrogram(canvas);
  disposeSpectrogram(canvas);
  assert.equal(disconnected, 1);
  assert.equal(removed, 1);
  assert.equal(cancelled, 1);
  renderSpectrogram(canvas, result);
  assert.equal(observers, 2);
  canvas.isConnected = false;
  resize(); pending();
  assert.equal(disconnected, 2);
  assert.equal(removed, 2);
});

function canvasContext(labels = []) {
  return {
    save() {}, restore() {}, translate() {}, rotate() {},
    setTransform() {}, createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {}, fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    fillText: text => labels.push(text), createLinearGradient: () => ({ addColorStop() {} }),
  };
}

test("shared gutters align the heatmap and playhead; legend runs weak-bottom to strong-top", () => {
  const result = spectrum(() => 0);
  const before = result.decibels.slice();
  for (const width of [300, 600, 1000]) {
    for (const pixelRatio of [1, 2]) {
      const properties = {};
      const rectangles = [], labels = [], gradients = [];
      const context = canvasContext();
      context.strokeRect = (...args) => rectangles.push(args);
      context.fillText = (...args) => labels.push(args);
      context.createLinearGradient = (...args) => {
        const stops = [];
        gradients.push({ args, stops });
        return { addColorStop: (...stop) => stops.push(stop) };
      };
      const canvas = {
        getContext: () => context,
        parentElement: { style: { setProperty: (key, value) => { properties[key] = value; } } },
        ownerDocument: { defaultView: { getComputedStyle: () => ({
          getPropertyValue: key => key === "--plot-gutter-left" ? "56px" : "80px",
        }) } },
      };
      const view = canvas.ownerDocument.defaultView;
      view.addEventListener = () => {};
      view.removeEventListener = () => {};
      renderSpectrogram(canvas, result, { width, height: 480, pixelRatio });
      const [left, top, plotWidth, plotHeight] = rectangles[0];
      assert.deepEqual(rectangles[0], [56, 34, width - 136, 394]);
      assert.equal(canvas.width, width * pixelRatio);
      const percent = name => parseFloat(properties[name]) / 100;
      for (const position of [0, 0.5, 1]) {
        const overlayX = width * (percent("--plot-left") + position * percent("--plot-width"));
        assert.ok(Math.abs(overlayX - (left + position * plotWidth)) < 1e-9);
      }
      assert.ok(Math.abs(percent("--plot-top") * 480 - top) < 1e-9);
      assert.ok(Math.abs(percent("--plot-height") * 480 - plotHeight) < 1e-9);
      assert.deepEqual(gradients[0].args, [0, top + plotHeight, 0, top]);
      assert.deepEqual(gradients[0].stops[0], [0, "rgb(4,13,31)"]);
      assert.deepEqual(gradients[0].stops.at(-1), [1, "rgb(255,242,164)"]);
      assert.equal(labels.find(([label]) => label === "-100")[2], top + plotHeight);
      assert.equal(labels.find(([label]) => label === "-20")[2], top);
      assert.ok(rectangles[1][0] > left + plotWidth);
      disposeSpectrogram(canvas);
    }
  }
  assert.deepEqual(result.decibels, before);
});

test("white surround preserves colored heatmap and aligns fractional/narrow CSS widths", () => {
  for (const displayedWidth of [219.5, 600.75, 1000.25]) {
    const properties = {}, fills = [];
    let image, plot;
    const context = canvasContext();
    context.fillRect = (...bounds) => fills.push({ color: context.fillStyle, bounds });
    context.putImageData = pixels => { image = pixels; };
    context.strokeRect = (...bounds) => { plot ??= bounds; };
    const canvas = {
      getContext: () => context,
      parentElement: {
        clientWidth: Math.round(displayedWidth),
        getBoundingClientRect: () => ({ width: displayedWidth }),
        style: { setProperty: (key, value) => { properties[key] = value; } },
      },
    };
    const result = spectrum(() => 0);
    // Two known levels exercise both ends of the unchanged color mapping.
    for (let frame = 0; frame < result.frameCount; frame++) {
      result.decibels[frame * result.binCount + 20] = -20;
    }
    renderSpectrogram(canvas, result, { maxFrequency: 1000, pixelRatio: 2 });
    assert.equal(fills[0].color, "#ffffff");
    assert.equal(fills.length, 2, "Only white surround and vertical legend are filled");
    assert.equal(fills[1].bounds[2], 10);
    assert.equal(fills[1].bounds[3], plot[3]);
    assert.ok(image.data.some((value, i) => i % 4 === 0 && value === 4));
    assert.ok(image.data.some((value, i) => i % 4 === 0 && value === 255));
    const left = parseFloat(properties["--plot-left"]) / 100 * displayedWidth;
    const width = parseFloat(properties["--plot-width"]) / 100 * displayedWidth;
    assert.ok(Math.abs(left - 56) < 1e-9);
    assert.ok(Math.abs(left + width - (displayedWidth - 80)) < 1e-9);
    for (const position of [0, 0.5, 1]) {
      assert.ok(Math.abs(left + width * position - (56 + (displayedWidth - 136) * position)) < 1e-9);
    }
    disposeSpectrogram(canvas);
  }
});
