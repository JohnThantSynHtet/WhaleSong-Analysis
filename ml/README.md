# Whalesong ML

FastAPI wrapper for Google MultiSpeciesWhale. It returns Orca and Blue Whale
candidates, plus window scores and secondary detections for all twelve classes.

Use **Python 3.13 on Windows, CPU**. Other environments are unverified.
From the repository root in PowerShell:

```powershell
py -3.13 -m venv ml/.venv
& ml/.venv/Scripts/python.exe -m pip install --cache-dir ml/.cache/pip -r ml/requirements-lock.txt
& ml/.venv/Scripts/python.exe -m pip install --no-deps --no-build-isolation -e ./ml
& ml/.venv/Scripts/python.exe -m whalesong_ml acquire
& ml/.venv/Scripts/python.exe -m uvicorn whalesong_ml.service:app --host 127.0.0.1 --port 8000 --workers 1
```

`acquire` downloads the pinned model and two publisher demo WAVs. Keep them for
offline use. `pyproject.toml` installs the `src/` package; the lock pins runtime
and test dependencies. No alternative models or training frameworks are needed.

- `GET /health`: readiness, busy state, and limits.
- `POST /v1/analyze`: raw WAV bytes, not multipart.
- `/docs` and `/openapi.json`: API parameters and response schemas.

```powershell
curl.exe http://127.0.0.1:8000/health
curl.exe --fail-with-body -H "Content-Type: audio/wav" --data-binary "@ml/fixtures/audio/Eg.wav" "http://127.0.0.1:8000/v1/analyze?recording_id=example&channel=0"
& ml/.venv/Scripts/python.exe -m pytest ml/tests -q
```

MacOS Commands
```shell
python3.13 -m venv ml/.venv &&
ml/.venv/bin/python -m pip install --cache-dir ml/.cache/pip -r ml/requirements-lock.txt &&
ml/.venv/bin/python -m pip install --no-deps --no-build-isolation -e ./ml &&
ml/.venv/bin/python -m whalesong_ml acquire &&
ml/.venv/bin/python -m uvicorn whalesong_ml.service:app --host 127.0.0.1 --port 8000 --workers 1
```

Tests need the acquired model/demo assets. For tests without them, add
`-m "not pretrained"`. Local Blue Whale and Orca demos remain at
`ml/reports/google-two-species/blue-native.wav` and
`ml/reports/google-expanded/boundary.wav`, with source metadata and saved results.
They are not bundled with a fresh checkout.

Use a zero-based `channel` or explicit `downmix=mean` for multichannel WAVs.
Limits: one analysis at a time, 256 MiB, 30 minutes, 32 channels, 384 kHz.
Busy requests return 503; cancellation waits for the worker before cleanup.
Keep the server local: there is no authentication, durable queue, or request deadline.

Scores are uncalibrated, thresholds default to a provisional 0.5, and candidate
bounds are approximate. See [audio and API details](docs/audio-analysis.md).
Models, WAVs, environments, caches, and generated outputs stay Git-ignored.
