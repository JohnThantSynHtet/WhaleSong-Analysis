function parseTags(text) {
  const tags = [];
  const parts = text.split(",");
  for (let i = 0; i < parts.length; i++) {
    const tag = parts[i].trim().toLowerCase();
    if (tag !== "" && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

function getSavedRecordingId(file) {
  if (!file) return null;

  for (const recording of audioMap.values()) {
    if (recording.rawAudioFile !== file &&
        recording.cleanAudioFile !== file) {
      continue;
    }

    if (recording.uploadStatus !== "SYNCED") return null;

    const id = recording.metadata?.id;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  return null;
}

async function fetchSavedAnnotations(audioId) {
  const response = await fetch(`/api/songs/${audioId}/annotations`);

  if (!response.ok) {
    throw new Error(
      `Could not load saved annotations (HTTP ${response.status}).`
    );
  }

  const annotations = await response.json();

  return annotations.map(annotation => ({
    id: annotation.id,
    time: annotation.time,
    note: annotation.note,
    tags: JSON.parse(annotation.tags)
  }));
}

async function loadRecordingAnnotations(file, recordingName) {
  const audioId = getSavedRecordingId(file);

  if (audioId !== null) {
    return await fetchSavedAnnotations(audioId);
  }

  return loadAnnotations(recordingName);
}

async function createSavedAnnotation(audioId, time, note, tagText) {
  const csrfResponse = await fetch(`/api/csrf`);

  if (!csrfResponse.ok) {
    throw new Error('Could not obtain the security token.');
  }

  const csrf = await csrfResponse.json();

  const response = await fetch(`/api/songs/${audioId}/annotations`, {
    method: `POST`,
    headers: {
      'Content-Type': 'application/json',
      [csrf.headerName]: csrf.token
    },
    body: JSON.stringify({
      time: Math.round(time * 1000) / 1000,
      note: note.trim(),
      tags: JSON.stringify(parseTags(tagText))
    })
  });

  if (!response.ok) {
    throw new Error(
      `Could not save annotation (HTTP ${response.status}).`
    );
  }

  return response.json();
}

async function  deleteSavedAnnotation(audioId, annotationId) {
  const csrfResponse = await fetch(`/api/csrf`);

  if (!csrfResponse.ok) {
    throw new Error('Could not obtain the security token.');
  }

  const csrf = await csrfResponse.json();

  const response = await fetch(
    `/api/songs/${audioId}/annotations/${annotationId}`,
    {
      method: 'DELETE',
      headers: {
        [csrf.headerName]: csrf.token
      }
    }
  );

  if (!response.ok) {
    throw new Error(
      `Could not delete annotation (HTTP ${response.status}).`
    );
  }
}

async function updateSavedAnnotation(audioId, annotationId, time, note, tagText) {
  const csrfResponse = await fetch('/api/csrf');

  if (!csrfResponse.ok) {
    throw new Error('Could not obtain the security token.');
  }

  const csrf = await csrfResponse.json();

  const response = await fetch(
    `/api/songs/${audioId}/annotations/${annotationId}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        [csrf.headerName]: csrf.token
      },
      body: JSON.stringify({
        time: Math.round(time * 1000) / 1000,
        note: note.trim(),
        tags: JSON.stringify(parseTags(tagText))
      })
    }
  );

  if (!response.ok) {
    throw new Error(`Could not update annotation (HTTP ${response.status}).`);
  }

  return response.json();
}

const noteFileHashes = new WeakMap();
let notesKey = "";
let notesFile = null;
let notesRefresh = 0;

function notesMessage(message) {
  document.getElementById("notesStatus").textContent = message;
}

async function annotationKey(file) {
  const response = await fetch('/api/auth/me');
  if (!response.ok) throw new Error('Sign in to access your browser-local notes.');
  const account = await response.json();
  if (typeof account.username !== 'string' || !account.username) throw new Error('Account unavailable.');
  if (!noteFileHashes.has(file)) {
    const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    noteFileHashes.set(file, Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join(''));
  }
  return 'notes:v2:' + JSON.stringify([account.username, noteFileHashes.get(file)]);
}

function loadAnnotations(recordingName) {
  try {
    const saved = localStorage.getItem(recordingName);
    if (!saved) return [];
    const notes = JSON.parse(saved);
    if (!Array.isArray(notes) || notes.some(note => !note || !Number.isFinite(note.time) || note.time < 0 ||
        typeof note.note !== 'string' || !Array.isArray(note.tags) || note.tags.some(tag => typeof tag !== 'string'))) {
      throw new Error();
    }
    return notes;
  } catch (error) {
    throw new Error('Saved notes are unreadable or browser storage is unavailable. No notes were changed.');
  }
}

function saveAnnotations(recordingName, notes) {
  try {
    localStorage.setItem(recordingName, JSON.stringify(notes));
  } catch (error) {
    throw new Error('Could not save notes in this browser. No changes were saved.');
  }
}

function addAnnotation(recordingName, time, note, tagText) {
  const notes = loadAnnotations(recordingName);

  notes.push({
    time: Math.round(time * 1000) / 1000,
    note: note.trim(),
    tags: parseTags(tagText)
  });

  notes.sort((a, b) => a.time - b.time);
  saveAnnotations(recordingName, notes);
}

function deleteAnnotation(recordingName, index) {
  const notes = loadAnnotations(recordingName);
  notes.splice(index, 1);
  saveAnnotations(recordingName, notes);
}

function getNotesRecordingName() {
  if (selectedIndex >= 0 && uploadedFiles[selectedIndex] === notesFile) return notesKey;
  return "";
}

async function checkNotesRecording(recordingName) {
  const file = notesFile;
  if (!file || !recordingName || recordingName !== getNotesRecordingName() ||
      await annotationKey(file) !== recordingName || file !== notesFile || recordingName !== getNotesRecordingName()) {
    await showAnnotations();
    throw new Error('The account or recording changed. Review the selected recording and try again.');
  }
}

function makeNoteItem(recordingName, note, index) {
  const item = document.createElement("li");
  const seek = document.createElement("button");
  seek.className = "note-item";
  seek.textContent = formatPreciseTime(note.time) + "  " + note.note;
  if (note.tags.length > 0) seek.textContent += "  [" + note.tags.join(", ") + "]";
  seek.addEventListener("click", function () {
    seekToNote(note.time);
  });
  const remove = document.createElement("button");
  remove.className = "note-delete";
  remove.textContent = "Delete";
  remove.addEventListener("click", async function () {
    try {
      await checkNotesRecording(recordingName);

      const audioId = getSavedRecordingId(notesFile);

      if (audioId !== null) {
        const notes = await fetchSavedAnnotations(audioId);

        const current = notes.find(saved => saved.id === note.id);

        if (!current || JSON.stringify(current) !== JSON.stringify(note)) {
          throw new Error('Notes changed. Refresh before deleting.');
        }

        await checkNotesRecording(recordingName);
        await deleteSavedAnnotation(audioId, note.id);
      } else {
        const notes = loadAnnotations(recordingName);

        if (JSON.stringify(notes[index]) != JSON.stringify(note)) {
          throw new Error('Notes changed. Refresh before deleting.');
        }

        deleteAnnotation(recordingName, index);
      }

      await showAnnotations();
    } catch (error) { notesMessage(error.message); }
  });
  const edit = document.createElement("button");
  edit.textContent = "Edit";
  edit.addEventListener("click", async function () {
    const text = prompt('Edit note', note.note);
    if (text === null) return;
    const tags = prompt('Edit tags, separated by commas', note.tags.join(', '));
    if (tags === null) return;
    try {
      await checkNotesRecording(recordingName);

      if (!text.trim() && !tags.trim()) {
        throw new Error('Type a note or a tag first.');
      }

      const audioId = getSavedRecordingId(notesFile);

      if (audioId !== null) {
        const notes = await fetchSavedAnnotations(audioId);
        const current = notes.find(saved => saved.id === note.id);

        if (!current || JSON.stringify(current) != JSON.stringify(note)) {
          throw new Error('Notes changed. Refresh before editing.');
        }

        await checkNotesRecording(recordingName);
        await updateSavedAnnotation(audioId, note.id, note.time, text, tags);
      } else {
        const notes = loadAnnotations(recordingName);

        if (JSON.stringify(notes[index]) !== JSON.stringify(note)) {
          throw new Error('Notes changed. Refresh before editing.');
        }

        notes[index] = {
          time: note.time,
          note: text.trim(),
          tags: parseTags(tags)
        };

        saveAnnotations(recordingName, notes);
      }
      //if (!text.trim() && !tags.trim()) throw new Error('Type a note or a tag first.');
      // const notes = loadAnnotations(recordingName);
      // if (JSON.stringify(notes[index]) !== JSON.stringify(note)) throw new Error('Notes changed. Refresh before editing.');
      // notes[index] = {time: note.time, note: text.trim(), tags: parseTags(tags)};
      // saveAnnotations(recordingName, notes);
      await showAnnotations();

    } catch (error) { notesMessage(error.message); }
  });
  item.appendChild(seek);
  item.appendChild(edit);
  item.appendChild(remove);
  return item;
}

async function showAnnotations() {
  const refresh = ++notesRefresh;
  const file = uploadedFiles[selectedIndex];
  notesKey = "";
  notesFile = file || null;
  document.getElementById("noteText").value = "";
  document.getElementById("noteTags").value = "";
  const list = document.getElementById("noteList");
  document.getElementById("addNoteButton").disabled = true;
  document.getElementById("exportNotesButton").disabled = true;
  document.getElementById("noNotes").hidden = false;
  list.hidden = true;
  list.textContent = "";
  notesMessage(file ? 'Checking account and recording…' : 'Load a recording to add notes.');
  if (!file) return;
  try {
    const name = await annotationKey(file);
    if (refresh !== notesRefresh || file !== uploadedFiles[selectedIndex]) return;
    const notes = await loadRecordingAnnotations(file, name);
    notesKey = name;
    document.getElementById("addNoteButton").disabled = false;
    document.getElementById("exportNotesButton").disabled = notes.length === 0;
    document.getElementById("noNotes").hidden = notes.length > 0;
    list.hidden = notes.length === 0;
    notesMessage('');
    for (let i = 0; i < notes.length; i++) {
      list.appendChild(makeNoteItem(name, notes[i], i));
    }
  } catch (error) {
    if (refresh === notesRefresh) notesMessage(error.message);
  }
}

function seekToNote(time) {
  if (!audioElement) return;
  time = Math.min(time, audioElement.duration);
  audioElement.currentTime = time;
  progressBar.value = time;
  currentTimeDisplay.textContent = formatTime(time);
  updateSpectrogramPlayhead();
  showPreciseTime();
}

async function addNoteFromForm() {
  const name = getNotesRecordingName();
  const noteBox = document.getElementById("noteText");
  const tagBox = document.getElementById("noteTags");
  if (name === "" || !audioElement) return;
  if (noteBox.value.trim() === "" && tagBox.value.trim() === "") {
    alert("Type a note or a tag first.");
    return;
  }
  const time = audioElement.currentTime;
  const text = noteBox.value;
  const tags = tagBox.value;
  try {
    await checkNotesRecording(name);
    const audioId = getSavedRecordingId(notesFile);
    if (audioId !== null) {
      await createSavedAnnotation(audioId, time, text, tags);
    } else {
      addAnnotation(name, time, text, tags);
    }
    await showAnnotations();
  } catch (error) { notesMessage(error.message); }
}

function makeNotesCsv(notes) {
  let text = "time_seconds,note,tags\n";
  for (let i = 0; i < notes.length; i++) {
    const note = notesCsvCell(notes[i].note);
    const tags = notesCsvCell(notes[i].tags.join(";"));
    text = text + notes[i].time.toFixed(3) + "," + note + "," + tags + "\n";
  }
  return text;
}

function notesCsvCell(text) {
  if (/^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

async function exportNotes() {
  const name = getNotesRecordingName();
  try {
    await checkNotesRecording(name);
    const url = URL.createObjectURL(new Blob([makeNotesCsv(loadAnnotations(name))], {type: 'text/csv'}));
    downloadLink(url, baseName(notesFile.name) + '-notes.csv');
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  } catch (error) { notesMessage(error.message); }
}

const showRecordingBeforeNotes = showRecording;
showRecording = function (file, audio, url, prepared, files) {
  showRecordingBeforeNotes(file, audio, url, prepared, files);
  showAnnotations();
};

document.getElementById("addNoteButton").addEventListener("click", addNoteFromForm);
document.getElementById("exportNotesButton").addEventListener("click", exportNotes);
window.addEventListener('accountchange', showAnnotations);
window.addEventListener('storage', showAnnotations);
showAnnotations();
