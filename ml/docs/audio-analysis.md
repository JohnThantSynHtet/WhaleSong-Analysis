# Audio and API details

See the [README](../README.md) for setup and server commands.

## Model and audio

We load `google/multispecies-whale/TensorFlow2/default/1` with TensorFlow SavedModel.
The [model contract](../fixtures/model-contract.json) pins its hashes and labels.
Inputs are float32 arrays of 120,000 samples at 24 kHz (five seconds).

SoundFile decodes float64 audio. We select a channel or explicitly mean-downmix,
resample with SoXR HQ, cast to float32, and right-pad short contexts with zeros.
There is no gain normalization or denoising. Opposite-phase channels can cancel
when averaged. Upsampling cannot recover frequencies missing from the source.

Google's frontend produces 161 frames; its exported score graph center-crops
128 frames starting at frame 16. Our adapter uses that crop and applies sigmoid
once. Tests compare scores directly with Google's exported scoring signature.
The third-party reference adapter used a prefix crop, which changes predictions;
that experimental adapter is not part of this application.

| ID | Meaning |
|---|---|
| Oo | Orca |
| Mn | Humpback whale |
| Eg | North Atlantic right whale |
| Be | Bryde's whale |
| Upcall | North Pacific right whale upcall |
| Bp | Fin whale |
| Call | Orca-associated call |
| Gunshot | North Pacific right whale gunshot |
| Echolocation | Orca-associated echolocation |
| Bm | Blue whale |
| Whistle | Orca-associated whistle |
| Ba | Minke whale |

These are twelve classes, not twelve species. Orca-associated call types are not
exclusive proof of Orca presence. There is no background class, and silence may
score above zero. Scores are independent, uncalibrated sigmoid outputs.

## Windows and events

The service uses five-second windows, a one-second hop, and batches of eight.
Source frame indices determine timestamps, avoiding accumulated rounding drift.
`start_seconds` and `audio_end_seconds` describe real audio; `window_end_seconds`
includes padding. Short nonempty recordings get one padded window. A 15-minute
recording produces 896 windows. Readers close on completion or error.

Each class is grouped independently at its configured threshold (default 0.5,
provisional and untuned). The service uses no gap bridging. Event bounds span
supporting windows, exclude padding, and are approximate review regions rather
than exact call boundaries. Different classes can overlap.

Events have deterministic IDs and finalization order. Sort by `start_seconds`
for a timeline. Missing predictions and unannotated intervals are never negatives.
Publisher examples are smoke tests, not an independent accuracy evaluation.

## HTTP contract

`POST /v1/analyze` accepts raw WAV bytes with `audio/wav`, `audio/x-wav`, or
`application/octet-stream`. Query parameters:

- `recording_id`: caller's identifier (default `recording`).
- `channel`: zero-based index; mono defaults to 0.
- `downmix=mean`: explicit alternative to selecting a channel.
- `thresholds`: URL-encoded JSON overrides such as `{"Oo":0.5,"Bm":0.5}`.

[Analysis schema 1.0](../schemas/analysis-v1.schema.json) reuses the
[prediction](../schemas/prediction-v1.schema.json) and
[detection](../schemas/detection-v1.schema.json) contracts. OpenAPI embeds these
same schemas; it does not define a separate response format.

- `detections`: Oo/Bm candidates; `other_detections`: remaining classes.
- `predictions`: every window's twelve scores/logits and audio/channel metadata.
- `prediction_run` and `detection_run`: settings, model handle/hash, source hash,
  coverage, timings, and completion metadata.

Only a fully received JSON response with `complete: true` is complete. Empty
candidate arrays are a valid success. Failures return `complete: false`, an error
code/message, and partial coverage when available. Prepared audio, successful
inference, and published rows are separate progress measures. Coverage counts
real audio once, excluding padding; it does not guarantee every call was detected.

HTTP codes: 200 success, 413 size/duration/format limits, 415 content type,
422 invalid parameters/audio, 500 processing failure, and 503 busy. Retry busy
requests after the active analysis finishes. Missing predictions are not zeros.

Uploads and intermediate JSONL files live in ignored `.cache/service/` temporary
directories. Results stream from disk after processing. Batches and decode buffers
bound server memory; clients parsing the whole JSON still need memory for it.
Cancellation retains the model lock and files until the worker exits. Process
crashes can leave temporary files. There is no automatic retry or resume.

The internal writers publish complete files before the completion summary.
A filename alone is not proof of completion. Failed writes preserve only the
acknowledged prefix; flush does not guarantee durability after power loss.
Optional fields may be added in version 1; incompatible field meanings require
a new major version. Consumers should reject unsupported major versions.

## Sources

- [Google model card](https://www.kaggle.com/models/google/multispecies-whale/TensorFlow2/default/1)
- [Google model overview](https://research.google/blog/whistles-songs-boings-and-biotwangs-recognizing-whale-vocalizations-with-ai/)
- [Reference adapter revision](https://github.com/kitzeslab/bioacoustics-model-zoo/blob/e720607a8cd487d4ac5d13112cc773ceae22289b/bioacoustics_model_zoo/multispecies_whale.py)

The reference documentation identifies an Apache 2.0 model license, but the
publisher terms were not independently verified and the artifact has no license
file. Verify terms before redistributing weights. Demo-audio redistribution terms
are also unverified. Both remain outside Git; download URLs and demo checksums
are in [manifest.json](../fixtures/manifest.json).
