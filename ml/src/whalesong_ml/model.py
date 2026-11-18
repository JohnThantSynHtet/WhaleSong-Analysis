"""CPU-only TensorFlow adapter. Scores are independent, uncalibrated sigmoids."""

import os
import time
import numpy as np

from .artifacts import MODEL_DIR, check_model, manifest


class WhaleModel:
    def __init__(self):
        # Must happen before importing TensorFlow; importing this module is cheap.
        os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
        os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
        import tensorflow as tf

        tf.config.set_visible_devices([], "GPU")
        self.tf = tf
        check_model()
        started = time.perf_counter()
        with tf.device("/CPU:0"):
            self.raw = tf.saved_model.load(str(MODEL_DIR))
            metadata = self.raw.signatures["metadata"]()
        self.load_seconds = time.perf_counter() - started
        self.labels = [s.decode("utf-8") for s in metadata["class_names"].numpy()]
        self.sample_rate = int(metadata["input_sample_rate"].numpy())
        self.context_samples = int(metadata["context_width_samples"].numpy())
        expected = manifest("model-contract.json")
        if (self.labels != expected["class_names"] or
                self.sample_rate != expected["input_sample_rate"] or
                self.context_samples != expected["context_width_samples"]):
            raise ValueError("Unexpected SavedModel input/output metadata")

    def predict(self, windows):
        x = np.asarray(windows)
        if x.dtype != np.float32 or x.ndim != 2 or x.shape[1] != self.context_samples or x.shape[0] == 0:
            raise ValueError(f"Expected nonempty float32 [batch, {self.context_samples}]")
        if not np.isfinite(x).all():
            raise ValueError("Nonfinite input samples")
        with self.tf.device("/CPU:0"):
            waveform = self.tf.convert_to_tensor(x[..., None])
            # Google's exported score graph center-crops 161 frontend frames to
            # 128. The third-party adapter takes [:128], which changes scores.
            full_spectrogram = self.raw.front_end(waveform)
            start = (self.tf.shape(full_spectrogram)[1] - 128) // 2
            spectrogram = full_spectrogram[:, start:start + 128, :]
            logits = self.raw.logits(spectrogram)
            scores = self.tf.math.sigmoid(logits)
        logits, scores = logits.numpy(), scores.numpy()
        if logits.shape != (len(x), len(self.labels)) or not np.isfinite(logits).all() or not np.isfinite(scores).all():
            raise RuntimeError("Invalid model output")
        return {"logits": logits, "scores": scores}

    def metadata(self):
        return {"class_names": self.labels, "input_sample_rate": self.sample_rate,
                "context_width_samples": self.context_samples,
                "context_seconds": self.context_samples / self.sample_rate,
                "score_semantics": "sigmoid(logit); uncalibrated independent scores",
                "spectrogram_crop": "center 128 frames, matching Google score signature",
                "tensorflow_version": self.tf.__version__,
                "visible_gpu_devices": [str(d) for d in self.tf.config.get_visible_devices("GPU")],
                "signatures": {k: str(v.structured_input_signature) + " -> " + str(v.structured_outputs)
                               for k, v in self.raw.signatures.items()}}
