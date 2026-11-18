import io
import asyncio
import copy
import json
import threading

from fastapi.testclient import TestClient
import numpy as np
import pytest
import soundfile as sf
import httpx
from jsonschema import Draft202012Validator, ValidationError
from referencing import Registry, Resource

from whalesong_ml.artifacts import ROOT
from whalesong_ml.detections import LABELS
from whalesong_ml.service import AnalysisResponse, create_app


def validate(body):
    schemas = {p.name: json.loads(p.read_text()) for p in (ROOT / "schemas").glob("*.schema.json")}
    registry = Registry().with_resources((name, Resource.from_contents(value)) for name, value in schemas.items())
    Draft202012Validator(schemas["analysis-v1.schema.json"], registry=registry).validate(body)


class Model:
    labels = list(LABELS)
    sample_rate = 24000
    context_samples = 120000

    def metadata(self):
        return {"test_model": True}

    def predict(self, samples):
        scores = np.full((len(samples), 12), .1)
        scores[:, 0] = .8
        scores[:, 9] = .7
        scores[:, 1] = .9
        return {"scores": scores, "logits": np.log(scores / (1 - scores))}


def wav(seconds=6, channels=1):
    stream = io.BytesIO()
    sf.write(stream, np.zeros((int(seconds * 2000), channels)), 2000, format="WAV")
    return stream.getvalue()


def post(client, content=None, **params):
    response = client.post("/v1/analyze", content=wav() if content is None else content,
                       headers={"Content-Type": "audio/wav"}, params=params)
    spec = client.get("/openapi.json").json()
    schema = spec["paths"]["/v1/analyze"]["post"]["responses"][str(response.status_code)]["content"]["application/json"]["schema"]
    Draft202012Validator({**schema, "components": spec["components"]}).validate(response.json())
    return response


def test_success_reuses_model_and_cleans_up(tmp_path):
    loaded = []

    def factory():
        loaded.append(True)
        return Model()

    with TestClient(create_app(model_factory=factory, work_dir=tmp_path)) as client:
        assert client.get("/health").json()["status"] == "ready"
        for _ in range(2):
            response = post(client, recording_id="sample")
            assert response.status_code == 200
            body = response.json()
            validate(body)
            assert body["complete"] and body["recording_id"] == "sample"
            assert len(body["predictions"]) == 2
            assert len(body["predictions"][0]["classes"]) == 12
            assert {e["class_id"] for e in body["detections"]} == {"Oo", "Bm"}
            assert [e["class_id"] for e in body["other_detections"]] == ["Mn"]
            assert body["prediction_run"]["inference"]["audio_seconds"] == 6
            assert body["predictions"][1]["audio"]["start_seconds"] == 1
            assert list(tmp_path.iterdir()) == []
        assert len(loaded) == 1


@pytest.mark.parametrize("content,params,status", [
    (b"", {}, 422), (b"not a WAV", {}, 422),
    (wav(channels=2), {}, 422), (wav(), {"channel": 1}, 422),
    (wav(), {"channel": 0, "downmix": "mean"}, 422),
    (wav(), {"thresholds": '{"Oo": true}'}, 422),
    (wav(), {"thresholds": '{"Bm": NaN}'}, 422),
    (wav(), {"thresholds": '{"missing": 0.1}'}, 422),
    (wav(), {"channel": -1}, 422),
], ids=["empty", "invalid-wav", "stereo", "invalid-channel", "both-options",
        "boolean-threshold", "nan-threshold", "unknown-class", "negative-channel"])
def test_invalid_requests(tmp_path, content, params, status):
    with TestClient(create_app(model_factory=Model, work_dir=tmp_path)) as client:
        response = post(client, content, **params)
        assert response.status_code == status
        validate(response.json())
        assert response.json()["complete"] is False
        assert not client.get("/health").json()["busy"]
        assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize("option", [{"channel": 1}, {"downmix": "mean"}])
def test_channels_padding_and_thresholds(tmp_path, option):
    with TestClient(create_app(model_factory=Model, work_dir=tmp_path)) as client:
        body = post(client, wav(2, 2), thresholds='{"Oo": 0.95}', **option).json()
        assert [e["class_id"] for e in body["detections"]] == ["Bm"]
        audio = body["predictions"][0]["audio"]
        assert audio["padded_samples"] == 72000
        assert audio["selected_channel"] == option.get("channel")
        assert body["detections"][0]["end_seconds"] == 2


@pytest.mark.parametrize("limits", [{"max_upload_bytes": 100}, {"max_seconds": 1}])
def test_limits(tmp_path, limits):
    with TestClient(create_app(model_factory=Model, work_dir=tmp_path, **limits)) as client:
        assert post(client).status_code == 413
        assert list(tmp_path.iterdir()) == []


def test_failure_reports_partial_coverage_and_allows_retry(tmp_path):
    class Broken(Model):
        calls = 0

        def predict(self, samples):
            self.calls += 1
            if self.calls == 2:
                raise RuntimeError("private model error")
            return super().predict(samples)

    with TestClient(create_app(model_factory=Broken, work_dir=tmp_path)) as client:
        response = post(client, wav(14))
        assert response.status_code == 500
        body = response.json()
        validate(body)
        assert body["complete"] is False
        assert body["coverage"]["inference"]["windows_succeeded"] == 8
        assert not body["coverage"]["inference"]["complete"]
        assert "private model error" not in response.text
        assert list(tmp_path.iterdir()) == []
        assert post(client).status_code == 200


def test_busy_does_not_block_health(tmp_path):
    entered, release = threading.Event(), threading.Event()

    class Slow(Model):
        def predict(self, samples):
            entered.set()
            assert release.wait(10)
            return super().predict(samples)

    with TestClient(create_app(model_factory=Slow, work_dir=tmp_path)) as client:
        responses = []
        thread = threading.Thread(target=lambda: responses.append(post(client)))
        thread.start()
        try:
            assert entered.wait(10)
            assert client.get("/health").json()["busy"]
            assert post(client).status_code == 503
        finally:
            release.set()
            thread.join(10)
        assert responses[0].status_code == 200


def test_delivery_failure_still_cleans_up(tmp_path):
    import anyio

    result = tmp_path / "response.json"
    result.write_text("{}")
    cleaned = []
    response = AnalysisResponse(result, lambda: cleaned.append(True))

    async def send(message):
        raise OSError("Disconnected")

    async def receive():
        return {"type": "http.disconnect"}

    async def run():
        with pytest.raises(OSError):
            await response({"type": "http", "method": "POST", "headers": []}, receive, send)

    anyio.run(run)
    assert cleaned == [True]


def test_grouping_failure_and_unsupported_upload(tmp_path, monkeypatch):
    def broken(*args, **kwargs):
        raise OSError("private output path")

    monkeypatch.setattr("whalesong_ml.service.detect", broken)
    with TestClient(create_app(model_factory=Model, work_dir=tmp_path)) as client:
        assert client.post("/v1/analyze", content=b"text").status_code == 415
        response = post(client)
        assert response.status_code == 500
        validate(response.json())
        assert "private output path" not in response.text
        assert not client.get("/health").json()["busy"]
        assert list(tmp_path.iterdir()) == []


def test_cancel_keeps_worker_files_and_lock_until_finished(tmp_path):
    entered, release = threading.Event(), threading.Event()

    class Slow(Model):
        calls = 0

        def predict(self, samples):
            self.calls += 1
            if self.calls == 1:
                entered.set()
                assert release.wait(10)
            return super().predict(samples)

    model = Slow()
    app = create_app(model_factory=lambda: model, work_dir=tmp_path)

    async def run():
        async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app), base_url="http://test"
        ) as client:
            async def send():
                return await client.post("/v1/analyze", content=wav(), headers={"Content-Type": "audio/wav"})

            task = asyncio.create_task(send())
            try:
                async with asyncio.timeout(5):
                    while not entered.is_set():
                        await asyncio.sleep(.01)
                for _ in range(2):
                    task.cancel()
                    await asyncio.sleep(.02)
                    assert not task.done()
                    assert (await client.get("/health")).json()["busy"]
                    assert list(tmp_path.glob("*/upload.wav"))
                    assert list(tmp_path.glob("*/predictions/predictions.jsonl.part"))
                    assert (await send()).status_code == 503
                    assert model.calls == 1
            finally:
                release.set()
                with pytest.raises(asyncio.CancelledError):
                    await asyncio.wait_for(task, 5)
            assert not list(tmp_path.iterdir())
            assert not (await client.get("/health")).json()["busy"]
            assert (await send()).status_code == 200

    asyncio.run(run())


def test_invalid_samples_are_422_but_model_value_error_is_500(tmp_path):
    class Broken(Model):
        def predict(self, samples):
            raise ValueError("model implementation failure")

    stream = io.BytesIO()
    sf.write(stream, [0, float("nan")], 24000, format="WAV", subtype="FLOAT")
    with TestClient(create_app(model_factory=Broken, work_dir=tmp_path)) as client:
        response = post(client, stream.getvalue())
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "invalid_audio"
        assert post(client).status_code == 500
        assert not list(tmp_path.iterdir())


def test_complete_schema_rejects_contradictions_and_accepts_no_events(tmp_path):
    with TestClient(create_app(model_factory=Model, work_dir=tmp_path)) as client:
        body = post(client, thresholds=json.dumps(dict.fromkeys(Model.labels, 1))).json()
        assert body["complete"] and not body["detections"] and not body["other_detections"]
        validate(body)
        for path, value in [
            (("complete",), False), (("status",), "failed"),
            (("prediction_run", "status"), "failed"),
            (("prediction_run", "prepared_audio", "complete"), False),
            (("prediction_run", "inference", "complete"), False),
            (("prediction_run", "publication", "complete"), False),
            (("detection_run", "status"), "partial"),
            (("detection_run", "complete"), False),
            (("detection_run", "input_complete"), False),
            (("detection_run", "coverage", "source_end_frame"), 0),
        ]:
            changed = copy.deepcopy(body)
            node = changed
            for key in path[:-1]:
                node = node[key]
            node[path[-1]] = value
            with pytest.raises(ValidationError):
                validate(changed)


@pytest.mark.pretrained
def test_real_model_api(tmp_path, real_model):
    from whalesong_ml.artifacts import ROOT
    from whalesong_ml.audio import load_window

    data = (ROOT / "fixtures/audio/Eg.wav").read_bytes()
    with TestClient(create_app(model_factory=lambda: real_model, work_dir=tmp_path)) as client:
        response = post(client, data)
        assert response.status_code == 200
        scores = [x["score"] for x in response.json()["predictions"][0]["classes"]]
        audio = load_window(ROOT / "fixtures/audio/Eg.wav", 24000, 120000)
        expected = real_model.predict(audio.samples[None])["scores"][0]
        np.testing.assert_allclose(scores, expected, atol=1e-5, rtol=1e-4)
