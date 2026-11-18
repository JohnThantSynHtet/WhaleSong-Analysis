function saveRecordings(files) {
  const names = files.map(function (file) {
    return file.name;
  });
  try {
    localStorage.setItem("recordingNames", JSON.stringify(names));
  } catch {
    // Dashboard storage must not interrupt recording selection or ML analysis.
  }
}

function showDashboard() {
  let names = [];
  try {
    const saved = JSON.parse(localStorage.getItem("recordingNames") || "[]");
    if (Array.isArray(saved)) names = saved;
  } catch {
    // Show an empty dashboard when saved names cannot be read.
  }
  document.getElementById("recordingCount").textContent = names.length;
  document.getElementById("dashboardList").innerHTML = names.map(function (name) {
    return "<li>" + escapeName(name) + "</li>";
  }).join("");
}

function escapeName(name) {
  return String(name).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

if (document.getElementById("dashboardList")) showDashboard();

// run the original renderFileList, then save the names that passed the WAV check
if (typeof renderFileList === "function") {
  const renderFileListBeforeDashboard = renderFileList;
  renderFileList = function () {
    renderFileListBeforeDashboard();
    saveRecordings(uploadedFiles);
  };
}
