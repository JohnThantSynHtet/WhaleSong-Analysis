package com.whalesong.app.audio;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import static org.junit.jupiter.api.Assertions.*;

class MlContractTest {
    private final JsonMapper json = JsonMapper.builder().build();
    private final MlClient client = new MlClient("http://127.0.0.1:8000",
            Duration.ofSeconds(1), Duration.ofSeconds(2), 1024 * 1024);

    private ObjectNode fixture(String name) throws Exception {
        try (var stream = getClass().getResourceAsStream("/ml/" + name + ".json")) {
            return (ObjectNode) json.readTree(stream);
        }
    }

    private boolean valid(ObjectNode body, int status, long id) {
        return client.valid(json.writeValueAsBytes(body), status, id);
    }

    @ParameterizedTest @ValueSource(strings = {"orca", "blue", "complete"})
    void acceptsRecordedSpeciesResponsesAndZeroDetections(String name) throws Exception {
        // Orca and Blue are unchanged responses from the real end-to-end run.
        ObjectNode body = fixture(name);
        assertTrue(valid(body, 200, Long.parseLong(body.path("recording_id").asText())));
        if (name.equals("complete")) assertTrue(body.path("detections").isEmpty());
        else assertFalse(body.path("detections").isEmpty());
    }

    @ParameterizedTest @ValueSource(strings = {
        "/primary_class_ids", "/prediction_run/model", "/prediction_run/model/metadata",
        "/prediction_run/model/class_ids", "/prediction_run/source_sha256",
        "/predictions/0/audio/start_seconds", "/predictions/0/audio/selected_channel",
        "/predictions/0/classes/0/class_id", "/predictions/0/classes/0/score", "/predictions/0/classes/0/logit",
        "/detections/0/start_seconds", "/detections/0/end_seconds", "/detections/0/max_score",
        "/detections/0/class_label", "/detections/0/model/handle", "/detections/0/model/artifact_sha256"
    })
    void rejectsMissingRequiredFields(String pointer) throws Exception {
        ObjectNode body = fixture("orca");
        int separator = pointer.lastIndexOf('/');
        ((ObjectNode) body.at(pointer.substring(0, separator))).remove(pointer.substring(separator + 1));
        assertFalse(valid(body, 200, 1), pointer);
    }

    @ParameterizedTest @ValueSource(strings = {"empty-classes", "class-order", "score-string", "score-high",
        "score-low", "logit-boolean", "timestamp-null", "negative-event", "fractional-frame", "class-label",
        "model-hash", "event-id", "truncated-complete", "event-recording", "audio-recording", "audio-index",
        "run-recording", "coverage-recording", "primary-classes", "fractional-count"})
    void rejectsMalformedValues(String problem) throws Exception {
        ObjectNode body = fixture("orca");
        ObjectNode score = (ObjectNode) body.at("/predictions/0/classes/0");
        ObjectNode audio = (ObjectNode) body.at("/predictions/0/audio");
        ObjectNode event = (ObjectNode) body.at("/detections/0");
        switch (problem) {
            case "empty-classes" -> body.path("predictions").get(0).path("classes").forEach(node -> ((ObjectNode) node).removeAll());
            case "class-order" -> score.put("class_id", "Bm");
            case "score-string" -> score.put("score", "0.8");
            case "score-high" -> score.put("score", 1.01);
            case "score-low" -> score.put("score", -0.01);
            case "logit-boolean" -> score.put("logit", true);
            case "timestamp-null" -> audio.putNull("start_seconds");
            case "negative-event" -> event.put("end_seconds", -1);
            case "fractional-frame" -> audio.put("source_end_frame", 2.5);
            case "class-label" -> event.put("class_label", "Blue whale");
            case "model-hash" -> ((ObjectNode) event.path("model").path("artifact_sha256")).put("saved_model.pb", "invalid");
            case "event-id" -> event.put("event_id", "not-a-hash");
            case "truncated-complete" -> event.put("potentially_truncated", true);
            case "event-recording" -> event.put("recording_id", "99");
            case "audio-recording" -> audio.put("recording_id", "99");
            case "audio-index" -> audio.put("window_index", 2);
            case "run-recording" -> ((ObjectNode) body.path("detection_run")).put("recording_id", "99");
            case "coverage-recording" -> ((ObjectNode) body.at("/prediction_run/prepared_audio")).put("recording_id", "99");
            case "primary-classes" -> body.putArray("primary_class_ids").add("Eg");
            case "fractional-count" -> ((ObjectNode) body.path("prediction_run")).put("expected_windows", 19.5);
        }
        assertFalse(valid(body, 200, 1), problem);
    }

    @Test void acceptsSchemaPermittedAdditionsNullChannelAndScoreBoundaries() throws Exception {
        ObjectNode body = fixture("complete");
        body.put("future_field", true);
        ((ObjectNode) body.path("class_labels")).put("future_label", "Additional label");
        ((ObjectNode) body.at("/prediction_run/model/metadata")).removeAll();
        // Prediction provenance is only constrained to an object in this schema.
        ((ObjectNode) body.at("/prediction_run/model/artifact_sha256")).removeAll();
        ((ObjectNode) body.at("/predictions/0/audio")).put("channel_policy", "mean").putNull("selected_channel");
        ((ObjectNode) body.at("/predictions/0/classes/0")).put("score", 0);
        ((ObjectNode) body.at("/predictions/0/classes/1")).put("score", 1);
        ((ObjectNode) body.path("prediction_run")).put("expected_windows", 1.0);
        assertTrue(valid(body, 200, 42));
    }

    private ObjectNode partialFailure() throws Exception {
        ObjectNode success = fixture("complete");
        ObjectNode failure = (ObjectNode) json.readTree(MlClient.error(500, "inference_failed", "Partial analysis").getBody());
        ObjectNode coverage = failure.putObject("coverage");
        for (String key : new String[]{"prepared_audio", "inference", "publication"}) {
            coverage.set(key, success.path("prediction_run").path(key).deepCopy());
        }
        ((ObjectNode) coverage.path("inference")).put("windows_succeeded", 0).put("source_end_frame", 0)
                .put("audio_seconds", 0).put("complete", false);
        ((ObjectNode) coverage.path("publication")).put("rows_written", 0).put("source_end_frame", 0)
                .put("complete", false).put("file", "predictions.jsonl.part");
        return failure;
    }

    @Test void acceptsNullPartialAndNotStartedFailureCoverage() throws Exception {
        ObjectNode body = partialFailure();
        assertTrue(valid(body, 500, 42));
        ObjectNode prepared = (ObjectNode) body.at("/coverage/prepared_audio");
        prepared.put("status", "not_started").put("complete", false).put("windows_prepared", 0)
                .put("source_end_frame", 0).put("prepared_seconds", 0)
                .putNull("total_source_frames").putNull("source_sample_rate");
        assertTrue(valid(body, 500, 42));
        body.putNull("coverage");
        assertTrue(valid(body, 500, 42));
        assertFalse(valid(body, 200, 42));
        assertFalse(valid(fixture("complete"), 500, 42));
    }

    @ParameterizedTest @ValueSource(strings = {"empty", "missing", "null-section", "wrong-type", "negative", "identity"})
    void rejectsMalformedFailureCoverage(String problem) throws Exception {
        ObjectNode body = partialFailure();
        ObjectNode coverage = (ObjectNode) body.path("coverage");
        switch (problem) {
            case "empty" -> coverage.removeAll();
            case "missing" -> coverage.remove("publication");
            case "null-section" -> coverage.putNull("inference");
            case "wrong-type" -> ((ObjectNode) coverage.path("inference")).put("complete", "false");
            case "negative" -> ((ObjectNode) coverage.path("publication")).put("rows_written", -1);
            case "identity" -> ((ObjectNode) coverage.path("prepared_audio")).put("recording_id", "99");
        }
        assertFalse(valid(body, 500, 42));
    }
}
