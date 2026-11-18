const tutorialSteps = [
  { title: "Upload recordings", text: "Click Upload WAVs at the top and pick one or more .wav files. Files that are not real WAVs are rejected with a message." },
  { title: "Pick a recording", text: "Your files show up in the Recording list. Click a name to load it." },
  { title: "Play and stop", text: "Click Play to listen and click it again to pause. Stop goes back to the start." },
  { title: "Move around", text: "Drag the progress bar to jump to any point. The time next to it shows where you are." },
  { title: "Waveform", text: "The waveform shows how loud the sound is over time. The blue part has already played." },
  { title: "Spectrogram", text: "The spectrogram shows which frequencies are in the sound over time. Brighter means louder." }
];

let currentStep = 0;

function showStep(number) {
  if (number < 0) number = 0;
  if (number > tutorialSteps.length - 1) number = tutorialSteps.length - 1;
  currentStep = number;
  document.getElementById("stepCount").textContent = "Step " + (number + 1) + " of " + tutorialSteps.length;
  document.getElementById("stepTitle").textContent = tutorialSteps[number].title;
  document.getElementById("stepText").textContent = tutorialSteps[number].text;
  document.getElementById("backButton").disabled = number === 0;
  const nextButton = document.getElementById("nextButton");
  if (number === tutorialSteps.length - 1) {
    nextButton.textContent = "Finish";
  } else {
    nextButton.textContent = "Next";
  }
}

function nextStep() {
  if (currentStep === tutorialSteps.length - 1) {
    window.location.href = "index.html";
  } else {
    showStep(currentStep + 1);
  }
}

if (typeof document !== "undefined" && document.getElementById("nextButton")) {
  document.getElementById("backButton").addEventListener("click", function () {
    showStep(currentStep - 1);
  });
  document.getElementById("nextButton").addEventListener("click", nextStep);
  showStep(0);
}
