import hashlib
import numpy as np
import pytest

from whalesong_ml.artifacts import checked_file
from whalesong_ml.model import WhaleModel


@pytest.mark.parametrize("data", [np.zeros((1, 120000), np.float64),
                                  np.zeros(120000, np.float32),
                                  np.zeros((1, 100), np.float32),
                                  np.zeros((0, 120000), np.float32),
                                  np.full((1, 120000), np.nan, np.float32)])
def test_input_rejected_before_model_call(data):
    model = WhaleModel.__new__(WhaleModel)
    model.context_samples = 120000
    with pytest.raises(ValueError):
        model.predict(data)


def test_checksum_rejects_modified_fixture(tmp_path):
    path = tmp_path / "test.wav"
    path.write_bytes(b"original")
    entry = {"file": path.name, "sha256": hashlib.sha256(b"original").hexdigest()}
    assert checked_file(tmp_path, entry) == path
    path.write_bytes(b"modified")
    with pytest.raises(ValueError, match="SHA-256"):
        checked_file(tmp_path, entry)


def test_missing_artifact_has_actionable_error(tmp_path):
    with pytest.raises(FileNotFoundError, match="acquire"):
        checked_file(tmp_path, {"file": "missing.wav", "sha256": "unused"})
