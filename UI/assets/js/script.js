const uploadButton = document.getElementById("uploadButton");
const audioFileInput = document.getElementById("audioFileInput");
const recordingInfo = document.getElementById("recordingInfo");
const errorMessage = document.getElementById("errorMessage");

const spectrogramCanvas = document.getElementById("spectrogramCanvas");
const spectrogramPlayhead = document.getElementById("spectrogramPlayhead");
const spectrogramStatus = document.getElementById("spectrogramStatus");
const fileListContainer = document.getElementById("fileListContainer");
const fileListEl = document.getElementById("fileList");

const progressBar = document.getElementById("progressBar");
const currentTimeDisplay = document.getElementById("currentTime");
const durationTimeDisplay = document.getElementById("durationTime");

const playButton = document.getElementById("playButton");
const stopButton = document.getElementById("stopButton");

class FileManager {
  constructor(container) {
    this.container = container;

    this.fileTree = document.createElement("div");
    this.fileTree.classList.add("file-tree");

    this.container.appendChild(this.fileTree);
  }

  clearItems() {
    this.fileTree.innerHTML = "";
  }

  getLibrary(library) {
    if (!(library && library.id && library.name)) {
      console.log("missing params.");
      console.log(library);
      return null;
    }

    return document.getElementById(`library_${library.id}_${library.name}`);
  }

  addLibrary(library) {

    const libraryId = `library_${library.id}_${library.name}`;

    if (this.getLibrary(library)) {
      return;
    }

    const libraryNode = document.createElement("div");

    console.log("toggle")

    const libraryToggle = new Button(23,107,135);
    const chevronIcon = document.createElement("i");
    chevronIcon.className = "fa-solid fa-chevron-right";

    const ellipsisBtn = new Button(0,0,0);

    ellipsisBtn.innerHTML = "<i class=\"fa-solid fa-ellipsis-vertical\"></i>";
    ellipsisBtn.classList.add("file-btn");
    ellipsisBtn.classList.add("btn");

    libraryToggle.appendChild(chevronIcon);
    libraryToggle.classList.add("btn");
    libraryToggle.classList.add("btn-text");
    libraryToggle.classList.add("file-btn");

    function toggleLibrary(e) {
      e.stopImmediatePropagation();

      contentsNode.hidden = !contentsNode.hidden;

      if (contentsNode.hidden)
      {
        chevronIcon.className = "fa-solid fa-chevron-right";
      }
      else
      {
        chevronIcon.className = "fa-solid fa-chevron-down";
      }
    }

    libraryToggle.addEventListener("click", toggleLibrary);

    ellipsisBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      contextMenu.show(e.pageX, e.pageY);
    });



    libraryNode.classList.add("folder");
    libraryNode.id = libraryId;

    const labelNode = document.createElement("div");
    labelNode.classList.add("file-label");

    labelNode.addEventListener("click", toggleLibrary);

    const iconNode = document.createElement("i");
    iconNode.className = "fa-solid fa-folder";

    const labelTitle = document.createElement("span");
    labelTitle.innerHTML = library.name;

    labelNode.appendChild(libraryToggle);
    labelNode.appendChild(iconNode);
    labelNode.appendChild(labelTitle);
    labelNode.appendChild(ellipsisBtn);

    libraryNode.appendChild(labelNode);

    const contentsNode = document.createElement("div");

    contentsNode.hidden = true;
    contentsNode.classList.add("file-contents");



    libraryNode.appendChild(contentsNode);

    libraryNode.addEventListener("dragover", (e) => {
      e.preventDefault();
    });

    libraryNode.addEventListener("drop", async (e) => {
      e.preventDefault();
      const songNode = document.getElementById(e.dataTransfer.getData("text"));
      const songId = songNode.dataset.songId;

      try {
        await moveRecordingToLibrary(songId, library.id);
        contentsNode.appendChild(songNode);

      } catch (error) {
        removeAnimationOnEnd(labelNode, "shake");
        console.error(error);
        new Toaster("Unable to move whalesong.").show();
      }


    });

    libraryNode.addEventListener("click", function () {
      console.log("click")
    });

    const contextMenu = new ContextMenu();

    contextMenu.addMenuItem({
      id: 1,
      label: "Rename",
      action: async () => {
        const newLibraryName = prompt("Please enter a new name for the library.", library.name);

        if (newLibraryName) {
          await renameLibrary(library.id, newLibraryName);
          await renderFileList();
        }
      },
      icon: "fa-solid fa-pencil"
    });

    contextMenu.addMenuItem({
      id: 2,
      label: "Delete",
      action: async () => {
        if (confirm("Are you sure you want to delete?")) {
          await deleteLibrary(library.id);
          await renderFileList();
        }
      },
      icon: "fa-solid fa-trash"
    });

    labelNode.addEventListener("contextmenu", function (e) {
      e.preventDefault();
      console.log("contextmenu");
      contextMenu.show(e.pageX, e.pageY);
    });

    this.fileTree.appendChild(libraryNode);
  }

  async openShareDialog(song) {
    const dialogNode = document.getElementById("share-dialog");

    dialogNode.innerHTML = `
        <div class="dialog-header">
            <h1 class="dialog-title">Share "<span id="share-filename"></span>"</h1>
            <button type="button" class="btn btn-close" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="dialog-body">
            <div>
                <label>
                    <div class="form-control pills-input">
                        <div class="pill-list" id="share-pill-list">

                        </div>
                        <input id="share-input"  placeholder="enter a username or email">
                    </div>
                </label>

                <input id="share-submit" class="btn" type="submit" value="Share">
            </div>

            <br>

            <h3>Shared With...</h3>

            <ul id="share-list">
            </ul>
        </div>`;

    const shareFilename = document.getElementById("share-filename");
    const shareList = document.getElementById("share-list");
    const sharePillList = document.getElementById("share-pill-list");
    const shareInput = document.getElementById("share-input");
    const btnClose = document.querySelector(".btn-close");
    const submitBtn = document.getElementById("share-submit");

    console.log(song);

    console.log(sharePillList);

    submitBtn.disabled = sharePillList.children.length === 0;

    btnClose.addEventListener("click", (e) => {
      dialogNode.close();
    });

    dialogNode.addEventListener("close", () => {
      console.log("Closed with:", dialogNode.returnValue);
      dialogNode.innerHTML = "";
    });

    async function addUser(username) {
      const form = new URLSearchParams();
      form.append("user", username.trim());

      const response = await fetch("/api/share/" + song.metadata.id, { method: "POST", body: form, headers: await csrfHeaders() });

      if (response.ok) {
        const listItemNode = document.createElement("li");
        const labelNode = document.createElement("div");

        labelNode.innerHTML = username;

        listItemNode.appendChild(labelNode);

        shareList.appendChild(listItemNode);
      }
    }

    submitBtn.addEventListener("click", async (e) => {
      Array.from(sharePillList.children).forEach((pill) => {
        let username = pill.dataset.username;

        addUser(username);
      });
    });

    shareInput.addEventListener("keydown", (e) => {
      if (e.key === "Backspace") {
        if (sharePillList.length <= 0) return;

        const activeElement = document.activeElement;

        if (sharePillList.contains(activeElement) && activeElement.classList.contains("pill-btn")) {
          activeElement.remove();
        } else if (sharePillList.lastElementChild) {
          sharePillList.focus();
        }
      }

      submitBtn.disabled = sharePillList.children.length === 0;
    });

    shareInput.addEventListener("input", (e) => {
      let username = "";
      const value = shareInput.value;

      for (let i = 0; i < value.length; ++i)
      {
        let char = value[i];
        if (char === ",") {
          if (username.length <= 0) continue;

          const pill = document.createElement("button");

          pill.classList.add("pill");
          pill.tabIndex = 0;

          pill.dataset.username = username;
          pill.innerHTML = `<img src="/assets/images/icons/profile.svg" width="36" height="36" alt="user profile picture"> ${username}`;

          const deleteBtn = document.createElement("button");
          deleteBtn.classList.add("pill-btn");
          deleteBtn.innerHTML = "<i class=\"fa-solid fa-close\"></i>";

          deleteBtn.addEventListener("click", () => {
            pill.remove();
            submitBtn.disabled = sharePillList.children.length === 0;
          });

          pill.appendChild(deleteBtn);

          sharePillList.appendChild(pill);

          shareInput.value = shareInput.value.slice(i + 1);

          username = "";
        } else {
          username += char;
        }
      }

      submitBtn.disabled = sharePillList.children.length === 0;
    });

    if (song.metadata.sharedWith) {
      for (const recipient of song.metadata.sharedWith) {
        console.log(recipient);

        const listItemNode = document.createElement("li");
        const labelNode = document.createElement("div");

        labelNode.innerHTML = recipient;

        listItemNode.appendChild(labelNode);

        shareList.appendChild(listItemNode);
      }
    }

    shareFilename.innerHTML = song.metadata.name;

    dialogNode.showModal();
  }

  getWhalesong(song) {
    return document.getElementById(`whalesong_${song.metadata.id}_${song.metadata.name}`);
  }

  clearActiveNode() {
    const activeNodes = this.fileTree.querySelectorAll(".btn-selected");

    activeNodes.forEach((node) => {
      node.classList.remove("btn-selected");
    })
  }

  addWhalesong(song) {
    if (this.getWhalesong(song)) {
      return;
    }

    const id = `whalesong_${song.metadata.id}_${song.metadata.name}`;

    const songNode = document.createElement("div");
    const labelNode = document.createElement("div");
    const contentsNode = document.createElement("div");

    const ellipsisBtn = new Button(0,0,0);

    ellipsisBtn.innerHTML = "<i class=\"fa-solid fa-ellipsis-vertical\"></i>";
    ellipsisBtn.classList.add("file-btn");
    ellipsisBtn.classList.add("btn");

    songNode.draggable = true;
    songNode.dataset.songId = song.metadata.id;

    songNode.addEventListener("dragstart", (e) => {
      // e.preventDefault();
      e.dataTransfer.setData("text", id);
    });

    labelNode.classList.add("file-label");
    labelNode.innerHTML = `${song.metadata.name}`;
    labelNode.appendChild(ellipsisBtn);

    contentsNode.classList.add("file-contents");
    songNode.classList.add("folder");
    songNode.id = id;

    songNode.appendChild(labelNode);
    songNode.appendChild(contentsNode);

    const rawAudioNode = document.createElement("button");

    rawAudioNode.classList.add("file-label");
    rawAudioNode.classList.add("btn");

    if (selectedFile === song.rawAudioFile) {
      rawAudioNode.classList.add("btn-selected");
    }

    rawAudioNode.innerHTML = "<i class=\"fa-solid fa-music\"></i> Raw Audio";

    rawAudioNode.addEventListener("click",  () => {
      this.clearActiveNode();
      rawAudioNode.classList.add("btn-selected");
      loadRecording(song.rawAudioFile, true);
    });

    contentsNode.appendChild(rawAudioNode);

    if (song.cleanAudioFile) {
      const cleanAudioNode = document.createElement("button");

      cleanAudioNode.classList.add("btn");
      cleanAudioNode.classList.add("file-label");

      if (selectedFile === song.cleanAudioFile) {
        cleanAudioNode.classList.add("btn-selected");
      }

      cleanAudioNode.innerHTML = "<i class=\"fa-solid fa-music\"></i> Cleaned Audio";

      cleanAudioNode.addEventListener("click",  ()=> {
        this.clearActiveNode();
        cleanAudioNode.classList.add("btn-selected");
        loadRecording(song.cleanAudioFile, true);
      });

      contentsNode.appendChild(cleanAudioNode);
    }

    const contextMenu = new ContextMenu();

    contextMenu.addMenuItem({
      id: 1,
      icon: "fa-solid fa-share",
      label: "Share With...",
      action: () => { this.openShareDialog(song); }
    });

    contextMenu.addMenuItem({
      id: 3,
      label: "Remove from Library",
      action: async () => {
        await removeRecordingFromLibrary(song.metadata.id);
        renderFileList();
      }
    });

    songNode.addEventListener("contextmenu", function (e) {
      e.preventDefault();
      contextMenu.show(e.pageX, e.pageY);
    });

    ellipsisBtn.addEventListener("click", (e) => {
      console.log(e);
      e.stopPropagation();

      contextMenu.show(e.pageX, e.pageY);
    });

    const libraryNode = this.getLibrary(song.metadata.library);

    if (libraryNode) {
      const folderContents = libraryNode.querySelector(".file-contents");
      folderContents.appendChild(songNode);
    }
    else {
      this.fileTree.appendChild(songNode);
    }

    console.log(song);
  }
}


const fileManager = new FileManager(fileListContainer);

let audioElement = null;
let audioObjectURL = null;
let uploadId = 0;
let uploadedFiles = [];
let selectedIndex = -1;
let selectedFile = null;
let selectedFileId = -1;

let audioMap = new Map();

const librarySelector = document.getElementById("librarySelector");
const libraryStatus = document.getElementById("libraryStatus");

async function loadLibraries() {
  if (!librarySelector) return;

  try {
    const libraries = await fetchLibraries();

    librarySelector.replaceChildren(new Option("All Recordings", "all"));

    for (const library of libraries) {
      librarySelector.add(new Option(library.name, String(library.id)));
    }

    libraryStatus.textContent = "";
    renderFileList();
  } catch (error) {
    console.error("Could not load libraries:", error);
    libraryStatus.textContent = "Libraries could not be loaded.";
  }
}

librarySelector?.addEventListener("change", renderFileList);

const createLibraryButton = document.getElementById("createLibraryButton");

createLibraryButton?.addEventListener("click", async function () {
  const name = prompt("Enter a name for the new library:");

  if (name === null) return;

  const trimmedName = name.trim();

  if (!trimmedName) {
    libraryStatus.textContent = "Library name cannot be empty.";
    return;
  }

  createLibraryButton.disabled = true;
  libraryStatus.textContent = "Creating library...";

  try {
    const library = await createLibrary(trimmedName);

    await loadLibraries();

    librarySelector.value = String(library.id);
    renderFileList();

    libraryStatus.textContent = `Created library: ${library.name}`;
  } catch (error) {
    console.error("Library creation failed:", error);
    libraryStatus.textContent = "Could not create library.";
  } finally {
    createLibraryButton.disabled = false;
  }
});

const renameLibraryButton = document.getElementById("renameLibraryButton");

renameLibraryButton?.addEventListener("click", async function() {
  const libraryId = librarySelector.value;

  if (libraryId === "all") {
    libraryStatus.textContent = "Select a library to rename.";
    return;
  }

  const currentName = librarySelector.selectedOptions[0].textContent;
  const name = prompt("Enter the new library name:", currentName);

  if (name === null) return;

  const trimmedName = name.trim();

  if (!trimmedName) {
    libraryStatus.textContent = "Library name cannot be empty";
    return;
  }

  if (trimmedName === currentName) return;

  renameLibraryButton.disabled = true;
  libraryStatus.textContent = "Renaming library...";

  try {
    await renameLibrary(libraryId, trimmedName);

    await loadLibraries();

    librarySelector.value = libraryId;
    renderFileList();

    libraryStatus.textContent = `Renamed library to: ${trimmedName}`;
  } catch (error) {
    console.error("Library rename failed:", error);
    libraryStatus.textContent = "Could not rename library.";
  } finally {
    renameLibraryButton.disabled = false;
  }
});

const deleteLibraryButton = document.getElementById("deleteLibraryButton");

deleteLibraryButton?.addEventListener("click", async function() {
  const libraryId = librarySelector.value;

  if (libraryId === "all") {
    libraryStatus.textContent = "Select a library to delete.";
    return;
  }

  const libraryName = librarySelector.selectedOptions[0].textContent;

  const confirmed = confirm(
    `Delete "${libraryName}"?\n\nRecordings in this library will be kept, but removed from the library.`
  );

  if (!confirmed) return;

  deleteLibraryButton.disabled = true;
  libraryStatus.textContent = "Deleting library...";

  try {
      await deleteLibrary(libraryId);
      await loadLibraries();

      librarySelector.value = "all";
      renderFileList();

      libraryStatus.textContent = `Deleted library: ${libraryName}`;
  } catch (error) {
    console.error("Library deletion failed:", error);
    libraryStatus.textContent = "Could not delete library.";
  } finally {
    deleteLibraryButton.disabled = false;
  }
});

const analysisPanel = typeof WhaleAnalysis === "undefined" ? null :
  new WhaleAnalysis(document.getElementById("whaleAnalysis"));

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}


function getUploadedFileNames() {
  return uploadedFiles.map(function (file) {
    return file.name;
  });
}

function rejectFile(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
  audioFileInput.value = "";
}

function updateSpectrogramPlayhead() {
  const duration = audioElement?.duration;
  const position = Number.isFinite(duration) && duration > 0 ? audioElement.currentTime / duration : 0;
  spectrogramPlayhead.style.setProperty("--playback-position", Math.max(0, Math.min(1, position)) * 100 + "%");
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) {
    return "00:00";
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);

  return (
    String(minutes).padStart(2, "0") +
    ":" +
    String(remainingSeconds).padStart(2, "0")
  );
}

/**
 * Restore previously saved recordings from the backend.
 */
async function restoreSavedRecordings() {
  try {
    const recordings = await fetchSavedRecordings();

    for (const audio of recordings) {
      const filename = audio.originalFilename || audio.name;

      if (!filename || audio.id == null) continue;

      const recordingKey = `saved-${audio.id}`;

      if (audioMap.has(recordingKey)) continue;

      try {
        const originalFile = await fetchOriginalAudioFile(audio);

        let cleanedFile = null;

        console.log(audio)

        if (audio.isCleaned) {
          try {
            cleanedFile = await fetchCleanAudioFile(audio);
          } catch (error) {
            console.error(
              "Could not restore denoised recording:",
              filename,
              error
            );
          }
        }

        audioMap.set(recordingKey, {
          uploadStatus: "SYNCED",
          cleanStatus: cleanedFile ? "CLEANED" : "NOT_CLEANED",
          rawAudioFile: originalFile,
          cleanAudioFile: cleanedFile,
          metadata: audio
        });

        renderFileList();

      } catch (error) {
        console.error("Could not restore recording:", filename, error);
      }
    }
  } catch (error) {
    console.error("Could not load saved recordings:", error);
  }
}

// function renderFileList() {
//   fileListContainer.hidden = audioMap.size === 0;
//
//
//   if (audioMap.size === 0) {
//     fileListEl.innerHTML = "";
//     return;
//   }
//
//   fileListEl.innerHTML = "";
//
//   audioMap.forEach(function (filedata, filename) {
//     const selectedLibrary = librarySelector?.value || "all";
//     const recordingLibraryId = filedata.metadata?.library?.id;
//
//     if (
//       selectedLibrary !== "all" &&
//       String(recordingLibraryId) !== selectedLibrary
//     ) {
//       return;
//     }
//
//     const displayName =
//       filedata.metadata?.originalFilename ||
//       filedata.rawAudioFile?.name ||
//       filename;
//
//     const li = document.createElement("li");
//     li.className = "file-list-item";
//
//     const nameSpan = document.createElement("span");
//     nameSpan.textContent = displayName;
//
//     if (filedata.uploadStatus === "SYNCED") {
//       nameSpan.innerHTML += ' <i class="fa-solid fa-cloud"></i>';
//     } else if (filedata.uploadStatus === "SYNCING") {
//       nameSpan.innerHTML += ' <i class="fa-solid fa-cloud-arrow-up"></i>';
//     }
//
//     li.appendChild(nameSpan);
//
//     const options = document.createElement("div");
//     options.classList.add("file-list-item--options");
//
//     if (filedata.cleanAudioFile != null) {
//       const cleanedFileButton = document.createElement("button");
//       cleanedFileButton.type = "button";
//       cleanedFileButton.classList.add("btn");
//       cleanedFileButton.textContent = "Denoised audio";
//
//       if (selectedFile === filedata.cleanAudioFile) {
//         li.classList.add("selected");
//         cleanedFileButton.classList.add("btn-selected");
//       }
//
//       cleanedFileButton.addEventListener("click", function () {
//         loadRecording(filedata.cleanAudioFile, true);
//         selectedFileId = filedata.metadata.id;
//       });
//
//       options.appendChild(cleanedFileButton);
//     }
//
//     if (filedata.rawAudioFile != null) {
//       const rawFileButton = document.createElement("button");
//       rawFileButton.type = "button";
//       rawFileButton.classList.add("btn");
//       rawFileButton.textContent = "Original audio";
//
//       if (selectedFile === filedata.rawAudioFile) {
//         li.classList.add("selected");
//         rawFileButton.classList.add("btn-selected");
//       }
//
//       rawFileButton.addEventListener("click", function () {
//         loadRecording(filedata.rawAudioFile, true);
//         selectedFileId = filedata.metadata.id;
//       });
//
//       options.appendChild(rawFileButton);
//     }
//
//     if (filedata.metadata?.id != null && filedata.uploadStatus === "SYNCED") {
//       const moveSelector = document.createElement("select");
//       moveSelector.className = "form-control";
//       moveSelector.setAttribute("aria-label", "Move recording to library");
//
//       const currentLibraryId = filedata.metadata.library?.id;
//
//       moveSelector.add(new Option("Move to library...", ""));
//
//       for (const option of librarySelector.options) {
//         if (option.value === "all") continue;
//         if (String(currentLibraryId) === option.value) continue;
//
//         moveSelector.add(new Option(option.textContent, option.value));
//       }
//
//       moveSelector.addEventListener("change", async function name() {
//         const destinationId = moveSelector.value;
//         if (!destinationId) return;
//
//         moveSelector.disabled = true;
//         libraryStatus.textContent = "Moving recording...";
//
//         try {
//           const updateAudio = await moveRecordingToLibrary(
//             filedata.metadata.id,
//             destinationId
//           );
//
//           filedata.metadata = updateAudio;
//           libraryStatus.textContent = "Recording move successfully.";
//           renderFileList();
//         } catch (error) {
//           console.error("Recording move failed:", error);
//           libraryStatus.textContent = "Could not move recording.";
//           moveSelector.disabled = false;
//           moveSelector.value = "";
//         }
//       });
//
//       options.appendChild(moveSelector);
//     }
//
//     if (
//       filedata.metadata?.id != null &&
//       filedata.metadata?.library?.id != null &&
//       filedata.uploadStatus === "SYNCED"
//     ) {
//       const removeButton = document.createElement("button");
//       removeButton.type = "button";
//       removeButton.className = "btn";
//       removeButton.textContent = "Remove from Library";
//
//       removeButton.addEventListener("click", async function () {
//         const confirmed = confirm(
//           "Remove this recording from its library?\n\nThe recording and audio file will be preserved."
//         );
//
//       if (!confirmed) return;
//
//       removeButton.disabled = true;
//       libraryStatus.textContent = "Removing recording from library...";
//
//       try {
//         const updatedAudio = await removeRecordingFromLibrary(
//           filedata.metadata.id
//         );
//
//         filedata.metadata = updatedAudio;
//         libraryStatus.textContent = "Recording removed from library.";
//         renderFileList();
//       } catch (error) {
//         console.error("Could not remove recording:", error);
//         libraryStatus.textContent = "Recording removed from library";
//         removeButton.disabled = false;
//       }
//     });
//
//   options.appendChild(removeButton);
// }
//
//   li.appendChild(options);
//   fileListEl.appendChild(li);
//   });
// }


async function renderFileList() {
  fileListContainer.hidden = audioMap.size === 0;
  fileListEl.innerHTML = "";

  fileManager.clearItems();

  if (audioMap.size === 0) {
    return;
  }

  const libraries = await fetchLibraries();

  for (let library of libraries) {
    fileManager.addLibrary(library);
  }

  audioMap.forEach(function (filedata, filename) {
    fileManager.addWhalesong(filedata);
  });
}

function updateFileListSelection() {
  const items = fileListEl.querySelectorAll(".file-list-item");
  const selectedLibrary = librarySelector?.value || "all";

  const recordings = Array.from(audioMap.values()).filter(function (recording) {
    if (selectedLibrary === "all") {
      return true;
    }

    return String(recording.metadata?.library?.id) === selectedLibrary;
  });

  items.forEach(function (item, index) {
    const recording = recordings[index];

    const selected = selectedFile && recording && (
      selectedFile === recording.rawAudioFile ||
      selectedFile === recording.cleanAudioFile
    );

    item.classList.toggle("selected", Boolean(selected));
  });
}

// Load the file as a candidate. The current recording stays untouched (and keeps
// playing) until the candidate's metadata and waveform are ready; then it is swapped in.
function loadRecording(file, autoplay = true) {
  selectedFile = file;

  updateFileListSelection();

  errorMessage.hidden = true;

  const currentUploadId = ++uploadId;
  const candidateURL = URL.createObjectURL(file);
  const candidate = new Audio(candidateURL);
  let failed = false;

  function discardCandidate() {
    if (failed) return;
    failed = true;
    candidate.removeEventListener("error", reportLoadFailure);
    candidate.pause();
    URL.revokeObjectURL(candidateURL);
  }

  function reportLoadFailure(error) {
    if (failed) return;
    if (error) console.error("Audio analysis failed:", error);
    discardCandidate();

    if (currentUploadId === uploadId) {
      rejectFile("The recording could not be opened.");
    }
  }

  candidate.addEventListener("error", reportLoadFailure);

  candidate.addEventListener("loadedmetadata", async function () {
    if (failed) return;

    if (currentUploadId !== uploadId) {
      discardCandidate();
      return;
    }

    let prepared;

    try {
      prepared = await prepareWaveform(candidateURL);
    } catch (error) {
      reportLoadFailure(error);
      return;
    }

    if (failed) return;

    if (currentUploadId !== uploadId) {
      discardCandidate();
      return;
    }

    candidate.removeEventListener("error", reportLoadFailure);

    showRecording(file, candidate, candidateURL, prepared);

    if (autoplay) playButton.onclick();
  }, { once: true });
}

// Swap the ready candidate in: stop the old recording, then update every panel.
function showRecording(file, audio, url, prepared) {
  if (audioElement) audioElement.pause();
  if (audioObjectURL) URL.revokeObjectURL(audioObjectURL);

  audioElement = audio;
  audioObjectURL = url;

  publishWaveform(prepared);

  const files = Array.from(audioMap.values()).flatMap(function (data) {
    return [data.rawAudioFile, data.cleanAudioFile].filter(Boolean);
  });

  selectedFile = file;
  uploadedFiles = files;
  selectedIndex = files.indexOf(file);

  renderFileList();

  const duration = formatTime(audio.duration);

  recordingInfo.innerHTML =
    "<h3>" + escapeHtml(file.name) + "</h3>" +
    '<div class="recording-details">' +
    '<span class="recording-label">File name</span><span>' + escapeHtml(file.name) + "</span>" +
    '<span class="recording-label">Duration</span><span>' + duration + "</span>" +
    '<span class="recording-label">Format</span><span>WAV</span>' +
    "</div>";

  progressBar.min = 0;
  progressBar.max = audio.duration || 0;
  progressBar.value = 0;

  currentTimeDisplay.textContent = "00:00";
  durationTimeDisplay.textContent = duration;

  playButton.disabled = false;
  stopButton.disabled = false;
  progressBar.disabled = false;
  backButton.disabled = false;
  forwardButton.disabled = false;

  playButton.innerHTML = '<i class="fa-solid fa-play"></i>';

  audio.addEventListener("timeupdate", function () {
    if (audio !== audioElement) return;

    progressBar.value = audio.currentTime;
    currentTimeDisplay.textContent = formatTime(audio.currentTime);
    updateSpectrogramPlayhead();
  });

  audio.addEventListener("ended", function () {
    if (audio !== audioElement) return;

    audio.currentTime = 0;
    updateSpectrogramPlayhead();

    progressBar.value = 0;
    currentTimeDisplay.textContent = "00:00";

    playButton.innerHTML = '<i class="fa-solid fa-play"></i>';
  });

  audio.addEventListener("play", function () {
    if (audio !== audioElement) return;
    playButton.innerHTML = '<i class="fa-solid fa-pause"></i>';
  });

  audio.addEventListener("pause", function () {
    if (audio !== audioElement) return;
    playButton.innerHTML = '<i class="fa-solid fa-play"></i>';
    updateSpectrogramPlayhead();
  });

  showSpectrogram(audio, prepared.decodedBuffer);

  // Only move the ML panel once the replacement recording is ready.
  analysisPanel?.select(
    file,
    prepared.decodedBuffer.numberOfChannels,
    audio,
    document.getElementById("detectionOverlay")
  );
}

// Spectrogram failures stay separate from waveform and playback.
async function showSpectrogram(audio, buffer) {
  spectrogramPlayhead.style.setProperty("--playback-position", "0%");
  spectrogramCanvas.hidden = true;
  spectrogramStatus.textContent = "Generating spectrogram…";
  spectrogramStatus.hidden = false;

  try {
    const { computeSpectrogram, renderSpectrogram } = await import(
      "./spectrogram/spectrogram.js?v=analysis-layout-2"
    );

    if (audio !== audioElement) return;

    renderSpectrogram(spectrogramCanvas, computeSpectrogram(buffer));
    updateSpectrogramPlayhead();

    spectrogramCanvas.hidden = false;
    spectrogramStatus.hidden = true;

  } catch (error) {
    console.error("Spectrogram generation failed:", error);

    if (audio !== audioElement) return;

    spectrogramCanvas.hidden = true;
    spectrogramStatus.textContent = "The spectrogram could not be generated. Playback is still available.";
    spectrogramStatus.hidden = false;
  }
}

uploadButton.addEventListener("click", function () {
  audioFileInput.click();
});

audioFileInput.addEventListener("change", async function () {
  const files = Array.from(audioFileInput.files || []);
  audioFileInput.value = "";

  if (files.length === 0) return;

  const currentUploadId = ++uploadId;

  const { validateWavBatch } = await import("./audio/wav-validation.js");

  if (currentUploadId !== uploadId) return;

  const { results } = await validateWavBatch(files);

  if (currentUploadId !== uploadId) return;

  const goodFiles = [];
  const errors = [];

  for (const result of results) {
    if (!result.valid) {
      errors.push(result.name + ": " + result.message);
    } else {
      goodFiles.push(files[result.index]);
    }
  }

  if (goodFiles.length > 0) {
    const newRecordingKeys = [];

    for (const file of goodFiles) {
      const recordingKey = `pending-${crypto.randomUUID()}`;

      audioMap.set(recordingKey, {
        uploadStatus: "NOT_SYNCED",
        cleanStatus: "NOT_CLEANED",
        rawAudioFile: file,
        cleanAudioFile: null,
        metadata: null
      });

      newRecordingKeys.push(recordingKey);
    }

    renderFileList();

    errorMessage.hidden = errors.length === 0;

    loadRecording(goodFiles[0], false);

    for (const recordingKey of newRecordingKeys) {
      syncAndClean(recordingKey);
    }
  }

  if (errors.length > 0) {
    rejectFile(errors.join(" "));
  }
});

async function syncAndClean(recordingKey) {
  let filedata = audioMap.get(recordingKey);

  if (!filedata) return;

  try {
    audioMap.set(recordingKey, {
      ...filedata,
      uploadStatus: "SYNCING"
    });

    renderFileList();

    const audioMetadata = await uploadRecording(filedata.rawAudioFile);

    filedata = audioMap.get(recordingKey);

    audioMap.set(recordingKey, {
      ...filedata,
      metadata: audioMetadata,
      uploadStatus: "SYNCED"
    });

    renderFileList();

    audioMap.set(recordingKey, {
      ...audioMap.get(recordingKey),
      cleanStatus: "CLEANING"
    });

    renderFileList();

    const newAudioMetadata = await requestCleanAudio(audioMetadata);

    filedata = audioMap.get(recordingKey);

    audioMap.set(recordingKey, {
      ...filedata,
      metadata: newAudioMetadata,
      cleanStatus: "CLEANED"
    });

    renderFileList();

    const cleanedAudioFile = await fetchCleanAudioFile(newAudioMetadata);

    filedata = audioMap.get(recordingKey);

    audioMap.set(recordingKey, {
      ...filedata,
      cleanAudioFile: cleanedAudioFile,
      cleanStatus: "CLEANED"
    });

    renderFileList();

  } catch (error) {
    console.error(error);

    filedata = audioMap.get(recordingKey);

    if (error instanceof UploadError) {
      audioMap.set(recordingKey, {
        ...filedata,
        uploadStatus: "SYNC_FAILED"
      });

      rejectFile(filedata.rawAudioFile.name + ": Could not sync to cloud");

    } else if (error instanceof CleanError) {
      audioMap.set(recordingKey, {
        ...filedata,
        cleanStatus: "CLEAN_FAILED"
      });

      rejectFile(filedata.rawAudioFile.name + ": Could not clean audio");

    } else {
      rejectFile(filedata.rawAudioFile.name + ": An unexpected error occurred");
    }

    renderFileList();
  }
}

playButton.onclick = () => {
  const audio = audioElement;
  if (!audio) return;

  if (audio.paused) {
    const playAttempt = audio.play();

    if (playAttempt && typeof playAttempt.catch === "function") {
      playAttempt.catch(function () {
        if (audio !== audioElement) return;
        playButton.innerHTML = '<i class="fa-solid fa-play"></i>';
      });
    }

    playButton.innerHTML = '<i class="fa-solid fa-pause"></i>';

  } else {
    audioElement.pause();
    updateSpectrogramPlayhead();
    playButton.innerHTML = '<i class="fa-solid fa-play"></i>';
  }
};

stopButton.onclick = () => {
  if (!audioElement) return;

  audioElement.pause();
  audioElement.currentTime = 0;

  updateSpectrogramPlayhead();

  progressBar.value = 0;
  currentTimeDisplay.textContent = "00:00";

  playButton.innerHTML = '<i class="fa-solid fa-play"></i>';
};

progressBar.oninput = () => {
  if (!audioElement) return;

  audioElement.currentTime = Number(progressBar.value);
  updateSpectrogramPlayhead();

  currentTimeDisplay.textContent = formatTime(audioElement.currentTime);
};

restoreSavedRecordings();
loadLibraries();