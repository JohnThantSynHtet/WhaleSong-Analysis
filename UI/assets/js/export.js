function getChannelStats(samples) {
  let peak = 0;
  let total = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = Math.abs(samples[i]);
    if (value > peak) {
      peak = value;
    }
    total = total + samples[i] * samples[i];
  }
  let rms = 0;
  if (samples.length > 0) {
    rms = Math.sqrt(total / samples.length);
  }
  return { peak: peak, rms: rms };
}

function getResultRows(fileName, buffer) {
  const rows = [];
  const duration = buffer.length / buffer.sampleRate;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const stats = getChannelStats(buffer.getChannelData(c));
    rows.push({
      fileName: fileName,
      durationSeconds: duration.toFixed(3),
      sampleRate: buffer.sampleRate,
      channels: buffer.numberOfChannels,
      samples: buffer.length,
      channel: c + 1,
      peak: stats.peak.toFixed(4),
      rms: stats.rms.toFixed(4)
    });
  }
  return rows;
}

function makeCsv(rows) {
  let text = "file_name,duration_seconds,sample_rate,channels,samples,channel,peak_amplitude,rms_amplitude\n";
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const name = '"' + String(row.fileName).replace(/"/g, '""') + '"';
    text = text + name + "," + row.durationSeconds + "," + row.sampleRate + "," + row.channels + "," + row.samples + "," + row.channel + "," + row.peak + "," + row.rms + "\n";
  }
  return text;
}

function baseName(fileName) {
  return String(fileName).replace(/\.wav$/i, "");
}

function downloadLink(url, fileName) {
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
}

function getCurrentFileName() {
  if (selectedIndex >= 0 && uploadedFiles[selectedIndex]) {
    return uploadedFiles[selectedIndex].name;
  }
  return "recording.wav";
}

// The waveform is drawn with clear(), so its background is transparent and the
// bars are black. Image viewers show transparent as black, so the PNG looked
// solid black. Copy it onto a white canvas before saving.
function withWhiteBackground(canvasEl) {
  const copy = document.createElement("canvas");
  copy.width = canvasEl.width;
  copy.height = canvasEl.height;
  const ctx = copy.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, copy.width, copy.height);
  ctx.drawImage(canvasEl, 0, 0);
  return copy;
}

function exportCanvas(canvasId, label) {
  const canvasEl = document.getElementById(canvasId);
  if (!decodedBuffer || !canvasEl || canvasEl.hidden || canvasEl.width === 0) {
    alert("Load a recording first.");
    return;
  }
  downloadLink(withWhiteBackground(canvasEl).toDataURL("image/png"), baseName(getCurrentFileName()) + "-" + label + ".png");
}

function exportResults() {
  if (!decodedBuffer) {
    alert("Load a recording first.");
    return;
  }
  const csv = makeCsv(getResultRows(getCurrentFileName(), decodedBuffer));
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  downloadLink(url, baseName(getCurrentFileName()) + "-results.csv");
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 1000);
}

const exportButtonIds = ["exportWaveformButton", "exportSpectrogramButton", "exportCsvButton"];

// Buttons stay disabled until a recording is loaded
function updateExportButtons() {
  const loaded = typeof decodedBuffer !== "undefined" && !!decodedBuffer;
  for (let i = 0; i < exportButtonIds.length; i++) {
    const button = document.getElementById(exportButtonIds[i]);
    if (button) {
      button.disabled = !loaded;
    }
  }
  return loaded;
}

if (typeof document !== "undefined") {
  updateExportButtons();
  document.getElementById("exportWaveformButton").addEventListener("click", function () {
    exportCanvas("waveform-canvas", "waveform");
  });
  document.getElementById("exportSpectrogramButton").addEventListener("click", function () {
    exportCanvas("spectrogramCanvas", "spectrogram");
  });
  document.getElementById("exportCsvButton").addEventListener("click", function () {
    exportResults();
  });
}

// run the original showRecording, then turn the export buttons on
if (typeof showRecording === "function") {
  const showRecordingBeforeExport = showRecording;
  showRecording = function (file, audio, url, prepared, files) {
    showRecordingBeforeExport(file, audio, url, prepared, files);
    updateExportButtons();
  };
}
