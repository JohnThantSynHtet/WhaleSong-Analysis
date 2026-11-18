/**
 * References:
 * - https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/AudioContext
 * - https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData -> Decodes WAV sound array buffer
 */

const noWaveFormDiv = document.getElementById("no-waveform");
const waveformContainer = document.querySelector(".waveform-container");
const waveformCanvas = document.getElementById("waveform-canvas");
const audioCtx = new AudioContext();

let canvas;
let analyzerReady = false;
let decodedBuffer;

async function setup() {
    canvas = createCanvas(waveformContainer.clientWidth, waveformContainer.clientHeight, waveformCanvas);

    // Have to reappend canvas to waveformContainer
    waveformContainer.appendChild(canvas.canvas);

    // Hide canvas until WAV file is loaded
    waveformCanvas.hidden = true;
}


// Waveform array
// Stores amplitudes
let ampArray; // [][maxAmp,maxNegativeAmp]

function calculateAmplitude(decodedBuffer) {
    const ampArray = new Array(Math.ceil(width));

    let channels = [];

    // Push channel frames
    // Accounting for mono and stereo
    for (let i = 0; i < decodedBuffer.numberOfChannels; ++i) {
        channels.push(decodedBuffer.getChannelData(i));
    }

    let samplesPerPixel = decodedBuffer.length / width;

    for (let i = 0; i < decodedBuffer.length; ++i) {
        let bucket = Math.floor(i / samplesPerPixel);

        if (ampArray[bucket] == null) {
            ampArray[bucket] = [0, 0]; // [max Amp, max negative Amp]
        }

        for (let j = 0; j < channels.length; ++j) {
            let amp = channels[j][i];

            if (amp > 0 && Math.abs(amp) > Math.abs(ampArray[bucket][0])) {
                ampArray[bucket][0] = amp;
            }

            if (amp < 0 && Math.abs(amp) > Math.abs(ampArray[bucket][1])) {
                ampArray[bucket][1] = amp;
            }
        }
    }

    for (let i = 0; i < ampArray.length; ++i) {
        if (ampArray[i] == null) {
            ampArray[i] = [0, 0]
        }
    }
    return ampArray;
}

async function prepareWaveform(audioURL) {
    const request = await fetch(audioURL);
    const arrayBuffer = await request.arrayBuffer();

    const buffer = await audioCtx.decodeAudioData(arrayBuffer);
    return { decodedBuffer: buffer, ampArray: calculateAmplitude(buffer) };
}

function publishWaveform(prepared) {
    decodedBuffer = prepared.decodedBuffer;
    ampArray = prepared.ampArray;
    analyzerReady = true;
    noWaveFormDiv.hidden = true;
    waveformCanvas.hidden = false;
}

function draw() {
    if (!analyzerReady) {
        clear();
        return;
    };

    clear();

    let colorThreshold = audioElement.currentTime / audioElement.duration * width;


    noStroke();

    for (let i = 0; i < ampArray.length; ++i) {
        if (i < colorThreshold) {
            fill("rgba(23, 107, 135, 1)");
        } else {
            fill("rgba(0,0,0,0.5)");
        }

        rect(i, height / 2, 1, ampArray[i][0] * height / 2);

        if (i < colorThreshold) {
            fill("rgba(23, 107, 135, 0.9)");
        } else {
            fill("rgba(0,0,0,0.4)");
        }

        rect(i, height / 2, 1, ampArray[i][1] * height / 2);
    }

    fill("black");
    text('1', 1, 12);
    text('0', 1, height / 2);
    text('-1', 1, height);

    stroke("rgba(0,0,0,0.25)");
    line(0, height / 2, width, height / 2);

    fill("rgba(0,0,0,0.5)");
    rect(colorThreshold, 0, 1, height);
}


// Recalculate Amplitude graph since waveform container width and height changed too.
async function windowResized() {
    if (analyzerReady) {

        resizeCanvas(waveformContainer.clientWidth, waveformContainer.clientHeight);

        analyzerReady = false;

        ampArray = calculateAmplitude(decodedBuffer);

        analyzerReady = true;
    }
}