async function csrfHeaders() {
    const response = await fetch('/api/csrf');
    if (!response.ok) throw new Error('Could not obtain a security token. Try again before submitting.');
    const token = await response.json();
    return {[token.headerName]: token.token};
}

function checkAuthentication(response) {
    if (response.status === 401 || response.status === 403) {
        throw new Error('Your session or security token may have expired. Sign in using the link above, then retry. Your local recordings are still available.');
    }
}

async function uploadRecording(file) {
    const form = new FormData();
    // Spring currently checks the extension case-sensitively.
    form.append('file', file, file.name.replace(/\.wav$/i, '.wav'));
    const headers = await csrfHeaders();
    let response;
    try {
        response = await fetch('/api/songs/upload', {method: 'POST', headers, body: form});
    } catch {
        throw new Error('Upload connection failed. Local playback is still available.');
    }
    checkAuthentication(response);
    if (!response.ok) {
        throw new Error(response.status === 413 ? 'The WAV exceeds the server upload limit.' :
            `Upload failed (HTTP ${response.status}). Local playback is still available.`);
    }
    try { return await response.json(); }
    catch { throw new Error('Upload returned an unreadable response. Analysis cannot continue.'); }
}

async function analyzeRecording(id, channel) {
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isInteger(channel) || channel < 0) {
        throw new Error("Choose an uploaded recording and a valid channel.");
    }
    const headers = await csrfHeaders();
    let response;
    try {
        response = await fetch(`/api/songs/analyze/${id}?channel=${channel}`, {method: "POST", headers});
    } catch {
        throw new Error("Could not reach Whalesong. Check the connection before retrying.");
    }
    checkAuthentication(response);
    const fallback = {
        404: "Recording unavailable. You may need to upload it again.",
        413: "The recording exceeds the analysis limits.",
        422: "Invalid WAV or channel selection.",
        500: "Analysis failed. No complete result is available.",
        502: "The ML service returned an invalid response.",
        503: "The ML service is busy or unavailable. Try again later.",
        504: "Analysis timed out and may still be running. Wait before retrying."
    };
    let body;
    try { body = await response.json(); }
    catch { throw new Error(fallback[response.status] || "Whalesong returned an unreadable response."); }
    if (!response.ok) {
        throw new Error(response.status === 504 ? fallback[504] :
            (typeof body?.error?.message === "string" ? body.error.message : fallback[response.status]) || "Analysis failed.");
    }
    return body;
}

async function getUserDetails() {
    const response = await fetch("/api/auth/me");

    if (!response.ok) {
        const json = await response.json();

        console.error(json);
        throw new Error("Could not fetch user details");
    }

    return await response.json();
}

async function requestEmailVerificationToken(userId) {

    const headers = await csrfHeaders();
    const response = await fetch(`/api/auth/email/requestCode/${userId}`, {
        method: "POST",
        headers: headers
    });

    if (!response.ok) {
        const json = await response.json();

        console.error(json);
        throw new Error("Could not fetch user details");
    }
}

async function verifyEmail(userId, emailToken) {

    const headers = await csrfHeaders();

    const response = await fetch(`/api/auth/email/verify/${userId}/${emailToken}`, {
        method: "POST",
        headers: headers
    });

    if (!response.ok) {
        const json = await response.json();

        console.error(json);
        throw new Error(json.message);
    }
}

async function requestCleanAudio(audio) {
    const headers = await csrfHeaders();

    const response = await fetch(`/api/songs/clean/${audio.id}`, {
        method: "POST",
        headers: headers
    });

    const json = await response.json();

    if (!response.ok) {
        console.error(json);
        throw new CleanError("Could not clean song");
    }

    return json;
}

/**
 * Cleans list of audio files, updates audio list with new audio object
 * @param audios List of audio objects
 */
async function cleanAudioFiles(audios) {
    const headers = await csrfHeaders();

    for (let i = 0; i < audios.length; ++i) {
        let audio = audios[i];

        try {
            audio = await requestCleanAudio(audio[i], {
                headers: headers
            });
        } catch (error) {
            console.error("Could not clean audio", audio);
        }
    }
}

async function fetchCleanAudioFile(audio) {
    const headers = await csrfHeaders();

    const response = await fetch(`/api/songs/file/${audio.id}?clean=1`,
        {
            headers: headers
        });

    const blob = await response.blob();

    if (!response.ok) {
        const json = await response.json();

        console.error(json);
        throw new Error("Could not get clean song");
    }

    return new File([blob], audio.originalFilename, {
        type: blob.type
    });
}

const mergeById = (arr1, arr2) => {
    const map = new Map();

    [...arr1, ...arr2].forEach(item => {
        map.set(item.id, { ...map.get(item.id), ...item });
    });

    return Array.from(map.values());
};

/**
 * Fetch all previously saved recordings
 * GET /api/songs/all
 */

async function fetchSavedRecordings() {
    const headers = await csrfHeaders();

    const allSongsResponse = await fetch("/api/songs/all", {
        headers: headers
    });

    const mineResponse = await fetch("/api/share/mine", {
        headers: headers
    });

    const withMeResponse = await fetch("/api/share/with-me", {
        headers: headers
    });

    if (!allSongsResponse.ok) {
        throw new Error("Could not fetch saved recordings");
    }

    if (!mineResponse.ok) {
        throw new Error("Could not fetch mine");
    }

    if (!withMeResponse.ok) {
        throw new Error("Could not fetch shared");
    }

    const allSongsList = await allSongsResponse.json();
    const mineList = await mineResponse.json();
    const withMeList = await withMeResponse.json();

    const sharedList = [...mineList,...withMeList];

    return mergeById(allSongsList, sharedList);
}

/**
 * Download the original audio for a saved recording.
 * GET /api/songs/file/{id}
 */

async function fetchOriginalAudioFile(audio) {
    const headers = await csrfHeaders();

    const response = await fetch("/api/songs/file/" + audio.id, {
        headers: headers
    });

    if (!response.ok) {
        throw new Error("Could not fetch original recording");
    }

    const blob = await response.blob();

    return new File([blob], audio.originalFilename || audio.name, {
        type: blob.type || "audio/wav"
    });
}

async function fetchLibraries() {
    const headers = await csrfHeaders();

    const response = await fetch("/api/libraries/all", {
        headers
    });

    checkAuthentication(response);

    if (!response.ok) {
        throw new Error("Could not load libraries");
    }

    return await response.json();
}

async function createLibrary(name) {
    const headers = await csrfHeaders();

    const response = await fetch("/api/libraries", {
        method: "POST",
        headers: {
            ...headers,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ name })
    });

    checkAuthentication(response);

    if (!response.ok) {
        throw new Error("Could not create library");
    }

    return await response.json();
}

async function renameLibrary(id, name) {
    const headers = await csrfHeaders();

    const response = await fetch(`/api/libraries/${id}`, {
        method: "PUT",
        headers: {
            ...headers,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ name })
    });

    checkAuthentication(response);

    if (!response.ok) {
        throw new Error("Could not rename library");
    }

    return await response.json();
}

async function deleteLibrary(id) {
    const headers = await csrfHeaders();

    const response = await fetch(`/api/libraries/${id}`, {
        method: "DELETE",
        headers
    });

    checkAuthentication(response);

    if (!response.ok) {
        throw new Error("Could not delete library");
    }
}

async function moveRecordingToLibrary(audioId, libraryId) {
    const headers = await csrfHeaders();

    const response = await fetch(`/api/libraries/move-song/${audioId}`, {
        method: "PUT",
        headers: {
        ...headers,
        "Content-Type": "application/json"
        },
        body: JSON.stringify({
            libraryId: Number(libraryId)
        })
    });

    checkAuthentication(response);

    if (!response.ok) {
        throw new Error("Could not move recording to library");
    }

    return await response.json();
}

async function removeRecordingFromLibrary(audioId) {
    const headers = await csrfHeaders();

    const response = await fetch(`/api/libraries/remove-song/${audioId}`, {
        method: "DELETE",
        headers
    });

    checkAuthentication(response);

    if (!response.ok) {
        throw new Error("Could not remove recording from library");
    }

    return await response.json();

}