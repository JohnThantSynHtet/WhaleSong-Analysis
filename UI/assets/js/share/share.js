function shareStatus(text) {
    document.getElementById("shareStatus").textContent = text;
}

async function shareUpload(row) {
    const user = prompt("Share " + row.name + " with (username):");
    if (!user) {
        return;
    }
    let tags = prompt("Tags (comma separated, optional):");
    if (!tags) {
        tags = "";
    }
    const parts = tags.split(",");
    const list = [];
    for (let i = 0; i < parts.length; i++) {
        let tag = parts[i].trim().toLowerCase();
        if (tag !== "") {
            if (!list.includes(tag)) {
                list.push(tag);
            }
        }
    }
    const form = new URLSearchParams();
    form.append("user", user.trim());
    form.append("tags", list.join(", "));
    const response = await fetch("/api/share/" + row.id, { method: "POST", body: form, headers: await csrfHeaders() });
    if (response.status === 404) {
        shareStatus("No user with that name");
    } else if (response.ok) {
        shareStatus("Shared " + row.name + " with " + user.trim());
        loadShareLists();
    } else {
        shareStatus("Could not share " + row.name);
    }
}

async function importShared(row) {
    const response = await fetch("/api/songs/file/" + row.id, {
        headers: await csrfHeaders()
    });
    if (!response.ok) {
        shareStatus("You don't have access to this recording");
        return;
    }
    const blob = await response.blob();
    const file = new File([blob], "shared-" + row.id + ".wav", { type: "audio/wav" });
    audioMap.set(file.name, {
        uploadStatus: "SYNCED",
        cleanStatus: "NOT_CLEANED",
        rawAudioFile: file,
        cleanAudioFile: null,
        metadata: { id: row.id, tags: row.tags }
    });
    renderFileList();
    loadRecording(file);
    shareStatus("Opened " + file.name);
}

async function loadShareLists() {
    let mine;
    let withMe;
    try {
        const mineResponse = await fetch("/api/share/mine", {
            headers: await csrfHeaders()
        });
        mine = await mineResponse.json();
        const withMeResponse = await fetch("/api/share/with-me", {
            headers: await csrfHeaders()
        });
        withMe = await withMeResponse.json();
    } catch (error) {
        shareStatus("Could not read the share lists from the server");
        return;
    }
    const myList = document.getElementById("myUploadList");
    const sharedList = document.getElementById("sharedWithMeList");
    myList.textContent = "";
    sharedList.textContent = "";
    for (let i = 0; i < mine.length; i++) {
        let text = mine[i].name + " (private)";
        if (mine[i].sharedWith.length > 0) {
            text = mine[i].name + " (shared with " + mine[i].sharedWith.join(", ") + ")";
        }
        const li = document.createElement("li");
        li.className = "file-list-item";
        li.innerHTML = `<span></span><div class="file-list-item--options"><button class="btn">Share</button><button class="btn">Copy link</button></div>`;
        li.querySelector("span").textContent = text;
        const buttons = li.querySelectorAll("button");
        buttons[0].addEventListener("click", function () {
            shareUpload(mine[i]);
        });
        buttons[1].addEventListener("click", function () {
            prompt("Copy this link:", location.origin + location.pathname + "?open=" + mine[i].id);
        });
        myList.appendChild(li);
    }
    for (let i = 0; i < withMe.length; i++) {
        let text = withMe[i].name + " from " + withMe[i].owner;
        if (withMe[i].tags !== "") {
            text = text + " [" + withMe[i].tags + "]";
        }
        const li = document.createElement("li");
        li.className = "file-list-item";
        li.innerHTML = `<span></span><div class="file-list-item--options"><button class="btn">Open</button></div>`;
        li.querySelector("span").textContent = text;
        li.querySelector("button").addEventListener("click", function () {
            importShared(withMe[i]);
        });
        sharedList.appendChild(li);
    }
}

async function startShare() {
    document.getElementById("shareRefreshButton").addEventListener("click", loadShareLists);
    try {
        const me = await getUserDetails();
        document.getElementById("shareWho").textContent = me.username;
    } catch (error) {
        shareStatus("Could not read who is logged in");
    }
    await loadShareLists();
    const id = new URLSearchParams(location.search).get("open");
    if (id) {
        importShared({ id: id });
    }
}

window.addEventListener("load", startShare);
