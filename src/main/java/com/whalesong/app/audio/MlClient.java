package com.whalesong.app.audio;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaLocation;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.SpecificationVersion;
import com.networknt.schema.OutputFormat;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Service
public class MlClient {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    // Maven packages the schemas from ml/schemas.
    private static final Schema CONTRACT = loadContract();
    private static final Set<Integer> ERRORS = Set.of(413, 415, 422, 500, 503);
    private final HttpClient client;
    private final String baseUrl;
    private final Duration timeout;
    private final int maxResponseBytes;

    public MlClient(@Value("${whalesong.ml.base-url:http://127.0.0.1:8000}") String baseUrl,
            @Value("${whalesong.ml.connect-timeout:3s}") Duration connectTimeout,
            @Value("${whalesong.ml.request-timeout:10m}") Duration timeout,
            @Value("${whalesong.ml.max-response-bytes:33554432}") int maxResponseBytes) {
        URI uri = URI.create(baseUrl);
        if (!Set.of("http", "https").contains(uri.getScheme()) || uri.getHost() == null
                || uri.getQuery() != null || uri.getFragment() != null || uri.getUserInfo() != null
                || timeout.isNegative() || timeout.isZero() || maxResponseBytes <= 0) {
            throw new IllegalArgumentException("Invalid ML client configuration");
        }
        this.baseUrl = baseUrl.replaceAll("/+$", "");
        this.timeout = timeout;
        this.maxResponseBytes = maxResponseBytes;
        this.client = HttpClient.newBuilder().connectTimeout(connectTimeout)
                .version(HttpClient.Version.HTTP_1_1).build();
    }

    public ResponseEntity<byte[]> analyze(Path file, long id, Integer channel, String downmix) {
        String query = "?recording_id=" + id;
        if (channel != null) query += "&channel=" + channel;
        if (downmix != null) query += "&downmix=mean";
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(baseUrl + "/v1/analyze" + query))
                    .timeout(timeout).header("Content-Type", "audio/wav")
                    .POST(HttpRequest.BodyPublishers.ofFile(file)).build();
            HttpResponse<byte[]> response = send(request);
            String type = response.headers().firstValue("Content-Type").orElse("");
            if (!type.split(";", 2)[0].equalsIgnoreCase("application/json")
                    || !valid(response.body(), response.statusCode(), id)) {
                return error(502, "invalid_ml_response", "ML service returned an invalid analysis response");
            }
            return ResponseEntity.status(response.statusCode()).contentType(MediaType.APPLICATION_JSON)
                    .body(response.body());
        } catch (HttpTimeoutException exc) {
            return error(504, "ml_timeout", "Analysis timed out; it may still be running. No retry was sent");
        } catch (InvalidResponse exc) {
            return error(502, "invalid_ml_response", "ML response ended before it could be validated");
        } catch (InterruptedException exc) {
            Thread.currentThread().interrupt();
            return error(503, "ml_interrupted", "Analysis request was interrupted");
        } catch (java.io.FileNotFoundException exc) {
            return error(500, "recording_unavailable", "Stored WAV could not be opened");
        } catch (IOException exc) {
            Throwable cause = exc;
            while (cause != null) {
                if (cause instanceof ResponseTooLarge) {
                    return error(502, "invalid_ml_response", "ML response exceeds the configured limit");
                }
                cause = cause.getCause();
            }
            return error(503, "ml_unavailable", "ML service connection failed");
        }
    }

    private HttpResponse<byte[]> send(HttpRequest request) throws IOException, InterruptedException {
        var headersReceived = new AtomicBoolean();
        var pending = client.sendAsync(request, info -> {
            headersReceived.set(true);
            return limitedBody();
        });
        try {
            // Include response delivery in the deadline, not just response headers.
            return pending.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException exc) {
            throw new HttpTimeoutException("Analysis deadline exceeded");
        } catch (ExecutionException exc) {
            if (exc.getCause() instanceof HttpTimeoutException timeoutError) throw timeoutError;
            if (exc.getCause() instanceof ResponseTooLarge tooLarge) throw tooLarge;
            if (headersReceived.get()) throw new InvalidResponse(exc.getCause());
            if (exc.getCause() instanceof IOException io) throw io;
            throw new IOException("ML request failed", exc.getCause());
        } finally {
            if (!pending.isDone()) pending.cancel(true);
        }
    }

    private static Schema loadContract() {
        Schema schema = SchemaRegistry.withDefaultDialect(SpecificationVersion.DRAFT_2020_12)
                .getSchema(SchemaLocation.of("classpath:ml/schemas/analysis-v1.schema.json"));
        schema.initializeValidators();
        return schema;
    }

    boolean valid(byte[] bytes, int status, long id) {
        try {
            JsonNode body = JSON.readTree(bytes);
            if (body == null || !CONTRACT.validate(body, OutputFormat.BOOLEAN)) return false;
            String recordingId = Long.toString(id);
            if (ERRORS.contains(status)) {
                return body.path("status").asText().equals("failed") && (body.path("coverage").isNull()
                        || body.path("coverage").path("prepared_audio").path("recording_id").asText().equals(recordingId));
            }
            if (status != 200 || !body.path("status").asText().equals("complete")) return false;
            JsonNode prediction = body.path("prediction_run"), detection = body.path("detection_run");
            JsonNode prepared = prediction.path("prepared_audio"), inferred = prediction.path("inference");
            JsonNode published = prediction.path("publication");
            // JSON Schema checks each object; these checks bind the result to this request.
            for (JsonNode node : List.of(body, prediction, detection, prepared)) {
                if (!node.path("recording_id").asText().equals(recordingId)) return false;
            }
            JsonNode expected = prediction.path("expected_windows");
            if (!expected.canConvertToInt() || expected.intValue() != body.path("predictions").size()) return false;
            for (JsonNode count : List.of(prepared.path("windows_prepared"), inferred.path("windows_succeeded"),
                    published.path("rows_written"), detection.path("coverage").path("rows_read"))) {
                if (!sameNumber(count, expected)) return false;
            }
            for (JsonNode coverage : List.of(prepared, inferred, published, detection.path("coverage"))) {
                if (!sameNumber(coverage.path("source_end_frame"), prepared.path("total_source_frames"))) return false;
            }
            int index = 0;
            for (JsonNode row : body.path("predictions")) {
                if (!row.path("recording_id").asText().equals(recordingId)
                        || !row.path("audio").path("recording_id").asText().equals(recordingId)
                        || !row.path("window_index").canConvertToInt() || row.path("window_index").intValue() != index++
                        || !sameNumber(row.path("window_index"), row.path("audio").path("window_index"))) return false;
            }
            for (String key : List.of("detections", "other_detections")) {
                for (JsonNode event : body.path(key)) {
                    if (!event.path("recording_id").asText().equals(recordingId)) return false;
                }
            }
            JsonNode events = detection.path("publication").path("events_written");
            return events.canConvertToInt() && events.intValue()
                    == body.path("detections").size() + body.path("other_detections").size();
        } catch (RuntimeException exc) {
            return false;
        }
    }

    private static boolean sameNumber(JsonNode first, JsonNode second) {
        return first.decimalValue().compareTo(second.decimalValue()) == 0;
    }

    private static class InvalidResponse extends IOException {
        InvalidResponse(Throwable cause) { super(cause); }
    }

    // Cancel while receiving, rather than allocating an unlimited response first.
    private HttpResponse.BodySubscriber<byte[]> limitedBody() {
        return new HttpResponse.BodySubscriber<>() {
            final HttpResponse.BodySubscriber<byte[]> delegate = HttpResponse.BodySubscribers.ofByteArray();
            Flow.Subscription subscription;
            long bytes;
            public CompletionStage<byte[]> getBody() { return delegate.getBody(); }
            public void onSubscribe(Flow.Subscription subscription) {
                this.subscription = subscription;
                delegate.onSubscribe(subscription);
            }
            public void onNext(List<ByteBuffer> buffers) {
                for (ByteBuffer buffer : buffers) bytes += buffer.remaining();
                if (bytes > maxResponseBytes) {
                    subscription.cancel();
                    delegate.onError(new ResponseTooLarge());
                } else delegate.onNext(buffers);
            }
            public void onError(Throwable error) { delegate.onError(error); }
            public void onComplete() { delegate.onComplete(); }
        };
    }

    private static class ResponseTooLarge extends IOException { }

    static ResponseEntity<byte[]> error(int status, String code, String message) {
        var body = JSON.createObjectNode();
        body.put("schema_version", "1.0").put("status", "failed").put("complete", false);
        body.set("error", JSON.valueToTree(Map.of("code", code, "message", message)));
        body.putNull("coverage");
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON).body(JSON.writeValueAsBytes(body));
    }
}
