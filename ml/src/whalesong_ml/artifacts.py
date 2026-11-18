"""Explicit acquisition and integrity checks; ordinary inference is offline."""

import hashlib
import json
import os
from pathlib import Path
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
HANDLE = "google/multispecies-whale/TensorFlow2/default/1"
MODEL_DIR = ROOT / ".cache/kagglehub/models" / HANDLE / "multispecies_whale"


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def manifest(name):
    return json.loads((ROOT / "fixtures" / name).read_text(encoding="utf-8"))


def checked_file(directory, entry):
    path = directory / entry["file"]
    if not path.is_file():
        raise FileNotFoundError(f"Missing {path}; run python -m whalesong_ml acquire")
    if sha256(path) != entry["sha256"]:
        raise ValueError(f"SHA-256 mismatch: {path}")
    return path


def model_hashes():
    if not (MODEL_DIR / "saved_model.pb").is_file():
        raise FileNotFoundError("Model missing; run python -m whalesong_ml acquire")
    return {str(p.relative_to(MODEL_DIR)).replace("\\", "/"): sha256(p)
            for p in sorted(MODEL_DIR.rglob("*")) if p.is_file()}


def check_model():
    expected = manifest("model-contract.json")["artifact_sha256"]
    if model_hashes() != expected:
        raise ValueError("Model artifact differs from the verified version-1 fingerprint")


def acquire():
    os.environ["KAGGLEHUB_CACHE"] = str(ROOT / ".cache/kagglehub")
    import kagglehub

    path = Path(kagglehub.model_download(HANDLE)) / "multispecies_whale"
    if path.resolve() != MODEL_DIR.resolve():
        raise RuntimeError(f"Unexpected model cache path: {path}")
    check_model()
    directory = ROOT / "fixtures/audio"
    directory.mkdir(parents=True, exist_ok=True)
    for entry in manifest("manifest.json")["recordings"]:
        path = directory / entry["file"]
        if not path.exists():
            temporary = path.with_suffix(path.suffix + ".part")
            try:
                with urllib.request.urlopen(entry["url"], timeout=60) as response:
                    temporary.write_bytes(response.read())
                if sha256(temporary) != entry["sha256"]:
                    raise ValueError(f"Downloaded checksum mismatch: {entry['file']}")
                temporary.replace(path)
            finally:
                temporary.unlink(missing_ok=True)
        checked_file(directory, entry)
    return {"model_handle": HANDLE, "model_directory": str(MODEL_DIR)}
