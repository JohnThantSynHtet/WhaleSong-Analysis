function formatPreciseTime(seconds) {
  const totalMs = Math.floor(seconds * 1000);
  const minutes = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return String(minutes).padStart(2, "0") + ":" + String(secs).padStart(2, "0") + "." + String(ms).padStart(3, "0");
}

function showPreciseTime() {
  if (!audioElement) return;
  document.getElementById("preciseTime").textContent = formatPreciseTime(audioElement.currentTime);
}

const seekBar = document.getElementById("progressBar");
if (seekBar) seekBar.step = "0.001";

function watchAudio(audio) {
  audio.addEventListener("timeupdate", showPreciseTime);
  audio.addEventListener("seeked", showPreciseTime);
  audio.addEventListener("pause", showPreciseTime);
  audio.addEventListener("play", keepShowingTime);
  showPreciseTime();
}

// run the original showRecording, then watch the new audio
if (typeof showRecording === "function") {
  const showRecordingBeforeTime = showRecording;
  showRecording = function (file, audio, url, prepared, files) {
    showRecordingBeforeTime(file, audio, url, prepared, files);
    watchAudio(audio);
  };
}

let preciseTimeFrame = null;

function keepShowingTime() {
  if (preciseTimeFrame !== null) cancelAnimationFrame(preciseTimeFrame);
  preciseTimeFrame = null;
  showPreciseTime();
  if (audioElement && !audioElement.paused) preciseTimeFrame = requestAnimationFrame(keepShowingTime);
}

function nudgeTime(amount) {
  if (!audioElement) return;
  let time = audioElement.currentTime + amount;
  if (time < 0) time = 0;
  if (time > audioElement.duration) time = audioElement.duration;
  audioElement.currentTime = time;
  showPreciseTime();
}

const backButton = document.getElementById("backTenMs");
const forwardButton = document.getElementById("forwardTenMs");
if (backButton && forwardButton) {
  backButton.addEventListener("click", function () { nudgeTime(-0.01); });
  forwardButton.addEventListener("click", function () { nudgeTime(0.01); });
}
