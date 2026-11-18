import os

import pytest

from whalesong_ml.artifacts import ROOT


def pytest_configure(config):
    # Let pytest number each run's folder instead of reusing one shared folder.
    if config.option.basetemp is None and "PYTEST_DEBUG_TEMPROOT" not in os.environ:
        root = ROOT / ".cache/pytest-runs"
        root.mkdir(parents=True, exist_ok=True)
        os.environ["PYTEST_DEBUG_TEMPROOT"] = str(root)


@pytest.fixture(scope="session")
def real_model():
    from whalesong_ml.model import WhaleModel
    # Explicitly selected pretrained tests must fail if assets are unavailable.
    return WhaleModel()


@pytest.fixture
def prediction_run(tmp_path):
    """Use the real writer with supplied scores, without loading TensorFlow."""
    import itertools
    import numpy as np
    import soundfile as sf
    from whalesong_ml.continuous import run_inference
    from whalesong_ml.detections import LABELS
    from whalesong_ml.windows import WindowReader

    sequence = itertools.count()

    def build(scores, *, rate=2000, frames=None, channels=1, **options):
        directory = tmp_path / f"input-{next(sequence)}"
        wav = directory.with_suffix(".wav")
        sf.write(wav, np.zeros((frames if frames is not None else (len(scores) + 4) * rate, channels)), rate)

        class Scores:
            labels = list(LABELS)
            sample_rate = 24000
            context_samples = 120000
            offset = 0

            def metadata(self):
                return {}

            def predict(self, samples):
                batch = scores[self.offset:self.offset + len(samples)]
                self.offset += len(samples)
                assert len(batch) == len(samples)
                values = np.array([[row.get(label, .1) for label in self.labels] for row in batch])
                return {"scores": values, "logits": np.zeros_like(values)}

        summary = run_inference(Scores(), WindowReader(wav, recording_id="test-recording", **options), directory)
        assert summary["expected_windows"] == len(scores)
        return directory

    return build
