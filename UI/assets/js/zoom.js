let zoomLevel = 1;
const maxZoom = 16;

function getZoomWindow(totalSamples, centerSample, zoom) {
  const size = Math.floor(totalSamples / zoom);
  let start = Math.floor(centerSample - size / 2);
  if (start < 0) start = 0;
  if (start + size > totalSamples) start = totalSamples - size;
  return { start: start, end: start + size };
}

function getZoomedAmplitudes(channels, start, end, buckets) {
  const result = [];
  const perBucket = (end - start) / buckets;
  for (let b = 0; b < buckets; b++) {
    let top = 0;
    let bottom = 0;
    const from = start + Math.floor(b * perBucket);
    const to = Math.max(from + 1, start + Math.floor((b + 1) * perBucket));
    for (let i = from; i < to && i < end; i++) {
      for (let c = 0; c < channels.length; c++) {
        const amp = channels[c][i];
        if (amp > top) top = amp;
        if (amp < bottom) bottom = amp;
      }
    }
    result.push([top, bottom]);
  }
  return result;
}

function setZoom(level) {
  zoomLevel = Math.min(maxZoom, Math.max(1, level));
  if (typeof document === "undefined") return;
  const label = document.getElementById("zoomLabel");
  if (label) label.textContent = "Zoom: " + zoomLevel + "x";
  const outButton = document.getElementById("zoomOutButton");
  const inButton = document.getElementById("zoomInButton");
  if (outButton) outButton.disabled = zoomLevel === 1 || !decodedBuffer;
  if (inButton) inButton.disabled = zoomLevel === maxZoom || !decodedBuffer;
}

function drawZoomedWaveform() {
  const channels = [];
  for (let c = 0; c < decodedBuffer.numberOfChannels; c++) {
    channels.push(decodedBuffer.getChannelData(c));
  }
  const center = audioElement.currentTime * decodedBuffer.sampleRate;
  const view = getZoomWindow(decodedBuffer.length, center, zoomLevel);
  const amps = getZoomedAmplitudes(channels, view.start, view.end, Math.ceil(width));
  const playX = (center - view.start) / (view.end - view.start) * width;

  clear();
  noStroke();
  for (let i = 0; i < amps.length; i++) {
    if (i < playX) {
      fill("rgba(23, 107, 135, 1)");
    } else {
      fill("rgba(0,0,0,0.5)");
    }
    rect(i, height / 2, 1, amps[i][0] * height / 2);
    rect(i, height / 2, 1, amps[i][1] * height / 2);
  }
  fill("black");
  text("1", 1, 12);
  text("0", 1, height / 2);
  text("-1", 1, height);
  stroke("rgba(0,0,0,0.25)");
  line(0, height / 2, width, height / 2);
  noStroke();
  fill("rgba(0,0,0,0.5)");
  rect(playX, 0, 1, height);
}

if (typeof draw === "function") {
  const drawBeforeZoom = draw;
  draw = function () {
    if (zoomLevel > 1 && analyzerReady && decodedBuffer && audioElement) {
      drawZoomedWaveform();
    } else {
      drawBeforeZoom();
    }
  };
}

if (typeof showRecording === "function") {
  const showRecordingBeforeZoom = showRecording;
  showRecording = function (file, audio, url, prepared, files) {
    showRecordingBeforeZoom(file, audio, url, prepared, files);
    setZoom(1);
  };
}

if (typeof document !== "undefined" && document.getElementById("zoomInButton")) {
  document.getElementById("zoomInButton").addEventListener("click", function () {
    setZoom(zoomLevel * 2);
  });
  document.getElementById("zoomOutButton").addEventListener("click", function () {
    setZoom(zoomLevel / 2);
  });
  setZoom(1);
}
