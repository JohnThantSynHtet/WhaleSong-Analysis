function getWavSampleRate(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const id = String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt " && offset + 16 <= view.byteLength) {
      return view.getUint32(offset + 12, true);
    }
    offset = offset + 8 + size + (size % 2);
  }
  return 0;
}

function buildReportHtml(info) {
  let html = "<!DOCTYPE html><html><head><meta charset=\"UTF-8\"><title>Report - " + escapeHtml(info.name) + "</title>";
  html += "<style>body { font-family: Arial, sans-serif; margin: 30px; color: #1f2933; } table { border-collapse: collapse; margin-bottom: 20px; } td, th { border: 1px solid #999; padding: 6px 10px; text-align: left; } img { max-width: 100%; border: 1px solid #ccc; margin-bottom: 20px; } @media print { button { display: none; } }</style>";
  html += "</head><body>";
  html += "<button onclick=\"window.print()\">Print / Save as PDF</button>";
  html += "<h1>Whalesong Analysis Report</h1>";
  html += "<p>Audio summary and browser-local notes. ML detection results are not included.</p>";
  if (info.notesMessage) html += "<p>" + escapeHtml(info.notesMessage) + "</p>";
  html += "<p>Made on " + escapeHtml(info.date) + "</p>";
  html += "<h2>Recording</h2><table>";
  html += "<tr><th>File name</th><td>" + escapeHtml(info.name) + "</td></tr>";
  html += "<tr><th>Duration</th><td>" + info.duration.toFixed(3) + " s</td></tr>";
  html += "<tr><th>Sample rate</th><td>" + info.sampleRate + " Hz</td></tr>";
  html += "<tr><th>Channels</th><td>" + info.channels + "</td></tr>";
  html += "<tr><th>Samples</th><td>" + info.samples + "</td></tr>";
  html += "</table>";
  html += "<h2>Amplitude</h2><table><tr><th>Channel</th><th>Peak</th><th>Average (RMS)</th></tr>";
  for (let i = 0; i < info.rows.length; i++) {
    html += "<tr><td>" + info.rows[i].channel + "</td><td>" + info.rows[i].peak + "</td><td>" + info.rows[i].rms + "</td></tr>";
  }
  html += "</table>";
  if (info.notes.length > 0) {
    html += "<h2>Notes</h2><table><tr><th>Time (s)</th><th>Note</th><th>Tags</th></tr>";
    for (let i = 0; i < info.notes.length; i++) {
      html += "<tr><td>" + info.notes[i].time.toFixed(3) + "</td><td>" + escapeHtml(info.notes[i].note) + "</td><td>" + escapeHtml(info.notes[i].tags.join(", ")) + "</td></tr>";
    }
    html += "</table>";
  }
  for (let i = 0; i < info.images.length; i++) {
    html += "<h2>" + escapeHtml(info.images[i].title) + "</h2><img src=\"" + info.images[i].src + "\" alt=\"" + escapeHtml(info.images[i].title) + "\">";
  }
  html += "</body></html>";
  return html;
}

function addReportImage(images, canvasId, title) {
  const canvasEl = document.getElementById(canvasId);
  if (canvasEl.hidden || canvasEl.width === 0) return;
  images.push({ title: title, src: withWhiteBackground(canvasEl).toDataURL("image/png") });
}

async function openReport() {
  if (!decodedBuffer || selectedIndex < 0 || !uploadedFiles[selectedIndex]) {
    alert("Load a recording first.");
    return;
  }
  const reportWindow = window.open("", "_blank");
  if (!reportWindow) {
    alert("Allow pop-ups to see the report.");
    return;
  }
  const file = uploadedFiles[selectedIndex];
  const buffer = decodedBuffer;
  const noteKey = getNotesRecordingName();
  try {
    const images = [];
    addReportImage(images, "spectrogramCanvas", "Spectrogram");
    addReportImage(images, "waveform-canvas", "Waveform");
    let notes = [];
    if (noteKey) {
      await checkNotesRecording(noteKey);
      notes = loadAnnotations(noteKey);
    }
    let sampleRate = getWavSampleRate(await file.arrayBuffer());
    if (sampleRate === 0) sampleRate = buffer.sampleRate;
    if (file !== uploadedFiles[selectedIndex] || buffer !== decodedBuffer || noteKey !== getNotesRecordingName()) {
      throw new Error('The recording or account changed. Open the report again.');
    }
    if (noteKey) await checkNotesRecording(noteKey);
    if (file !== uploadedFiles[selectedIndex] || buffer !== decodedBuffer) {
      throw new Error('The recording changed. Open the report again.');
    }
    reportWindow.document.write(buildReportHtml({
      name: file.name,
      date: new Date().toLocaleString(),
      duration: buffer.duration,
      sampleRate: sampleRate,
      channels: buffer.numberOfChannels,
      samples: Math.round(buffer.duration * sampleRate),
      rows: getResultRows(file.name, buffer),
      notes: notes,
      notesMessage: noteKey ? '' : 'Notes were unavailable or not loaded and are not included in this report.',
      images: images
    }));
    reportWindow.document.close();
  } catch (error) {
    reportWindow.close();
    alert(error.message || 'Could not create the report. Try again.');
  }
}

const showRecordingBeforeReport = showRecording;
showRecording = function (file, audio, url, prepared, files) {
  showRecordingBeforeReport(file, audio, url, prepared, files);
  document.getElementById("reportButton").disabled = false;
};

document.getElementById("reportButton").addEventListener("click", openReport);
