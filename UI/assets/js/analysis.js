class WhaleAnalysis {
    constructor(root, request = analyzeRecording, upload = uploadRecording) {
        this.root = root;
        this.request = request;
        this.upload = upload;
        this.entries = new WeakMap();
        this.selected = null;
        this.pending = null;
        this.audio = null;
        this.overlay = null;
        this.interval = null;
        this.frame = null;
        this.playbackNodes = [];
        this.chosenEvent = null;
        this.filter = 'all';
        this.onPlayback = () => this.updatePlayback();
        this.onPause = () => { this.interval = null; this.updatePlayback(); };
        this.ui = Object.fromEntries([...root.querySelectorAll('[data-analysis]')]
            .map(element => [element.dataset.analysis, element]));
        this.ui.analyze.addEventListener('click', () => this.analyze());
        this.ui.channel.addEventListener('change', () => {
            if (!this.selected) return;
            this.stopInterval();
            this.chosenEvent = null;
            this.filter = 'all';
            this.selected.channel = Number(this.ui.channel.value);
            this.render();
        });
        this.ui.species.addEventListener('change', () => {
            this.stopInterval();
            this.chosenEvent = null;
            this.filter = this.ui.species.value;
            this.render();
        });
        this.render();
    }

    select(file, channelCount, audio = null, overlay = null) {
        this.stopInterval();
        if (this.audio) {
            for (const type of ['timeupdate', 'playing', 'seeked']) this.audio.removeEventListener(type, this.onPlayback);
            this.audio.removeEventListener('pause', this.onPause);
        }
        this.audio = audio;
        this.overlay = overlay;
        if (audio) {
            for (const type of ['timeupdate', 'playing', 'seeked']) audio.addEventListener(type, this.onPlayback);
            audio.addEventListener('pause', this.onPause);
        }
        this.chosenEvent = null;
        this.filter = 'all';
        if (!this.entries.has(file)) {
            console.log(file);
            this.entries.set(file, {rawAudioFile: file, channelCount, id: selectedFileId > 0 ? selectedFileId : null,
                channel: 0, results: new Map()});
        }
        this.selected = this.entries.get(file);
        this.render();
    }

    async analyze() {
        const entry = this.selected;
        if (this.pending || !entry) return;
        const channel = entry.channel;
        this.stopInterval();
        this.chosenEvent = null;
        this.pending = {entry, channel};
        entry.results.set(channel, {status: 'loading', uploading: !entry.id});
        this.render();
        try {
            console.log(selectedFileId)
            if (!entry.id && selectedFileId > -1) {
                entry.id = selectedFileId;
            }

            if (!entry.id) {
                console.log(entry.id);
                const metadata = await this.upload(entry.rawAudioFile);
                if (!Number.isSafeInteger(metadata?.id) || metadata.id < 1) {
                    throw new Error('Upload returned no valid recording ID. Analysis cannot continue.');
                }
                entry.id = metadata.id;
            }
            const id = entry.id;

            entry.results.set(channel, {status: 'loading'});
            this.render();
            const result = await this.request(id, channel);
            const run = result.prediction_run;
            const detection = result.detection_run;
            // Spring validates the full schema; also check identity before showing results.
            if (result.schema_version !== '1.0' || result.status !== 'complete' || result.complete !== true ||
                result.recording_id !== String(id) || run?.status !== 'complete' ||
                run?.inference?.complete !== true || detection?.complete !== true ||
                detection?.input_complete !== true || !Array.isArray(result.detections) ||
                !Array.isArray(result.other_detections) ||
                !result.predictions?.length || result.predictions.some(row =>
                    row.recording_id !== String(id) || row.audio?.selected_channel !== channel)) {
                throw new Error('No complete, matching analysis was returned. Results are unavailable.');
            }
            const events = result.detections;
            const otherEvents = result.other_detections;
            if (events.some(event => !['Oo', 'Bm'].includes(event.class_id)) ||
                otherEvents.some(event => !Object.hasOwn(WhaleAnalysis.labels, event.class_id) || ['Oo', 'Bm'].includes(event.class_id)) ||
                [...events, ...otherEvents].some(event =>
                event.recording_id !== String(id) || event.selected_channel !== channel ||
                event.input_complete !== true ||
                !Number.isFinite(event.start_seconds) || !Number.isFinite(event.end_seconds) ||
                event.start_seconds < 0 || event.end_seconds <= event.start_seconds ||
                !Number.isFinite(event.max_score) || event.max_score < 0 || event.max_score > 1)) {
                throw new Error('Invalid detection data returned. Results are unavailable.');
            }
            events.sort((a, b) => a.start_seconds - b.start_seconds ||
                a.end_seconds - b.end_seconds || a.class_id.localeCompare(b.class_id));
            otherEvents.sort((a, b) => a.start_seconds - b.start_seconds || a.end_seconds - b.end_seconds);
            entry.results.set(channel, {status: 'success', events, otherEvents});
        } catch (error) {
            entry.results.set(channel, {status: 'failed', message: error.message || 'Analysis failed.'});
        } finally {
            this.pending = null;
            this.render();
        }
    }

    render() {
        const entry = this.selected;
        const result = entry?.results.get(entry.channel);
        const status = result?.status || 'idle';
        this.root.dataset.state = status;
        this.ui.recording.textContent = entry ? entry.rawAudioFile.name : 'No recording selected';
        this.ui.channel.replaceChildren();
        for (let channel = 0; channel < (entry?.channelCount || 1); channel++) {
            const option = document.createElement('option');
            option.value = String(channel);
            option.textContent = `Channel ${channel}`;
            this.ui.channel.appendChild(option);
        }
        this.ui.channel.value = String(entry?.channel || 0);
        this.ui.channel.disabled = !entry;
        this.ui.analyze.disabled = !entry || Boolean(this.pending);
        this.ui.analyze.textContent = status === 'loading' ? 'Analyzing…' : 'Analyze Recording';
        this.ui.status.textContent = {idle: entry ? 'Ready' : 'Select a recording',
            loading: result?.uploading ? 'Uploading…' : 'Analyzing…', success: 'Analysis complete', failed: 'Analysis failed'}[status];
        let message = '';
        if (status === 'failed') message = result.message;
        else if (status === 'loading') {
            message = result.uploading ? 'Uploading the original WAV. Playback remains available.' :
                'You can keep playing audio or select another recording.';
        } else if (this.pending) message = 'Another analysis is running. Please wait before analyzing again.';
        else if (entry && !entry.id) message = 'The original WAV uploads when you first analyze it.';
        this.ui.message.textContent = message;
        this.ui.results.hidden = status !== 'success';
        this.ui.rows.replaceChildren();

        this.overlay?.replaceChildren();
        this.playbackNodes = [];
        if (status !== 'success') return;
        const allEvents = [...result.events, ...result.otherEvents]
            .sort((a, b) => a.start_seconds - b.start_seconds || a.end_seconds - b.end_seconds);
        this.ui.species.replaceChildren();
        for (const [id, label] of [['all', 'All species / classes'], ...Object.entries(WhaleAnalysis.labels)]) {
            const option = document.createElement('option');
            option.value = id;
            const count = id === 'all' ? allEvents.length : allEvents.filter(event => event.class_id === id).length;
            option.textContent = `${label} (${count})`;
            this.ui.species.appendChild(option);
        }
        this.ui.species.value = this.filter;
        const events = allEvents.filter(event => this.filter === 'all' || event.class_id === this.filter);
        this.ui.total.textContent = `${events.length} of ${allEvents.length} candidates`;
        this.ui.empty.hidden = events.length > 0;
        this.ui.empty.textContent = allEvents.length ? 'No candidates for this filter. Choose another species or class.' :
            'No candidates at the current thresholds. This does not establish absence.';
        this.ui.table.hidden = !events.length;
        for (const event of events) {
            const row = document.createElement('tr');
            for (const text of [WhaleAnalysis.labels[event.class_id],
                `${WhaleAnalysis.time(event.start_seconds)}–${WhaleAnalysis.time(event.end_seconds)}`, event.max_score.toFixed(4)]) {
                const cell = document.createElement('td');
                cell.textContent = text;
                row.appendChild(cell);
            }
            const actions = document.createElement('td');
            for (const [text, play] of [['Seek', false], ['Play interval', true]]) {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = text;
                button.disabled = !this.audio;
                button.addEventListener('click', () => this.activate(event, play, entry, result));
                actions.appendChild(button);
            }
            row.appendChild(actions);
            this.ui.rows.appendChild(row);
            this.playbackNodes.push({node: row, event});
        }
        this.renderOverlay(entry, result, events);
        this.updatePlayback();
    }

    stopInterval() {
        if (this.interval) this.audio?.pause();
        this.interval = null;
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.frame = null;
    }

    activate(event, play, entry, result) {
        const audio = this.audio;
        if (entry !== this.selected || entry.results.get(entry.channel) !== result ||
            !audio || !Number.isFinite(audio.duration) || event.start_seconds >= audio.duration) return;
        this.stopInterval();
        this.chosenEvent = event;
        audio.currentTime = event.start_seconds;
        audio.dispatchEvent(new Event('timeupdate'));
        if (play) {
            this.interval = {start: event.start_seconds, end: Math.min(event.end_seconds, audio.duration)};
            const interval = this.interval;
            audio.play().catch(() => {
                if (audio !== this.audio || this.interval !== interval) return;
                this.stopInterval();
                this.ui.message.textContent = 'Playback could not start. Use the Play control to try again.';
            });
        }
        this.updatePlayback();
    }

    updatePlayback() {
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.frame = null;
        const audio = this.audio;
        if (!audio) return;
        if (this.interval && audio.currentTime >= this.interval.end) {
            const end = this.interval.end;
            this.stopInterval();
            audio.currentTime = end;
        } else if (this.interval && audio.currentTime < this.interval.start) this.interval = null;
        for (const {node, event} of this.playbackNodes) {
            node.dataset.selected = String(event === this.chosenEvent);
            node.dataset.active = String(event === this.chosenEvent && audio.currentTime >= event.start_seconds && audio.currentTime < event.end_seconds);
        }
        if (!audio.paused && this.playbackNodes.length) this.frame = requestAnimationFrame(this.onPlayback);
    }

    renderOverlay(entry, result, events) {
        if (!this.overlay || !Number.isFinite(this.audio?.duration) || this.audio.duration <= 0) return;
        const labelEnds = [];
        for (const event of events.filter(event => event.start_seconds < this.audio.duration)) {
            const band = document.createElement('button');
            band.type = 'button';
            band.className = 'detection-band';
            band.title = `${WhaleAnalysis.labels[event.class_id]} unverified candidate: ${WhaleAnalysis.time(event.start_seconds)}–${WhaleAnalysis.time(event.end_seconds)}. Score ${event.max_score.toFixed(4)}. Click to seek.`;
            band.setAttribute('aria-label', band.title);
            const label = document.createElement('span');
            label.className = 'detection-label';
            label.textContent = `${WhaleAnalysis.labels[event.class_id]}\n${event.max_score.toFixed(2)}`;
            // Stagger overlapping labels only; each interval spans all frequencies.
            let lane = labelEnds.findIndex(end => end <= event.start_seconds);
            if (lane < 0) lane = labelEnds.length;
            labelEnds[lane] = event.end_seconds;
            label.style.top = `${3 + lane * 34}px`;
            band.appendChild(label);
            band.style.left = event.start_seconds / this.audio.duration * 100 + '%';
            band.style.width = (Math.min(event.end_seconds, this.audio.duration) - event.start_seconds) / this.audio.duration * 100 + '%';
            band.addEventListener('click', () => this.activate(event, false, entry, result));
            this.overlay.appendChild(band);
            this.playbackNodes.push({node: band, event});
        }
    }

    static labels = {Oo: 'Orca', Bm: 'Blue Whale', Mn: 'Humpback Whale', Eg: 'North Atlantic Right Whale',
        Be: "Bryde’s Whale", Bp: 'Fin Whale', Ba: 'Minke Whale', Call: 'Orca-associated call',
        Whistle: 'Orca-associated whistle', Echolocation: 'Orca-associated echolocation',
        Upcall: 'North Pacific Right Whale upcall', Gunshot: 'North Pacific Right Whale gunshot'};

    static time(seconds) {
        const tenths = Math.round(seconds * 10);
        return `${String(Math.floor(tenths / 600)).padStart(2, '0')}:${
            String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
    }

}
