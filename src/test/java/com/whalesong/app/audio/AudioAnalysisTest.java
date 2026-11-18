package com.whalesong.app.audio;

import com.sun.net.httpserver.HttpServer;
import com.whalesong.app.AudioCleaner.AudioCleaner;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Optional;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AudioAnalysisTest {
    @TempDir Path temp;
    final JsonMapper json = JsonMapper.builder().build();
    final AudioRepository repository = mock(AudioRepository.class);
    final AtomicInteger calls = new AtomicInteger();
    HttpServer server;
    ExecutorService executor;
    AudioService audio;
    Audio recording;
    MockMvc mvc;
    Path wav;
    byte[] response;
    volatile byte[] received;
    volatile String contentType, query;
    int status = 200;
    long delay;
    boolean delayBody;
    boolean truncate;

    @BeforeEach void setup() throws Exception {
        response = getClass().getResourceAsStream("/ml/complete.json").readAllBytes();
        audio = new AudioService();
        ReflectionTestUtils.setField(audio, "audioRepository", repository);
        ReflectionTestUtils.setField(audio, "storageRoot", temp);
        recording = new Audio();
        recording.setId(42L);
        recording.setFilepath("/uploads/2026/10/11/");
        recording.setRealFilename("original.wav");
        recording.setCleaned(true);
        when(repository.findById(42L)).thenReturn(Optional.of(recording));
        wav = temp.resolve("uploads/2026/10/11/original.wav");
        Files.createDirectories(wav.getParent());
        Files.write(wav, new byte[]{82, 73, 70, 70, 1, 2, 3, 4});
        Files.write(wav.resolveSibling("original_cleaned.wav"), new byte[]{9});
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        executor = Executors.newCachedThreadPool();
        server.setExecutor(executor);
        server.createContext("/v1/analyze", exchange -> {
            calls.incrementAndGet();
            received = exchange.getRequestBody().readAllBytes();
            contentType = exchange.getRequestHeaders().getFirst("Content-Type");
            query = exchange.getRequestURI().getRawQuery();
            try {
                if (!delayBody) Thread.sleep(delay);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(status, response.length + (truncate ? 100 : 0));
                if (delayBody) Thread.sleep(delay);
                exchange.getResponseBody().write(response);
                exchange.getResponseBody().flush();
            } catch (InterruptedException exc) {
                Thread.currentThread().interrupt();
            } finally {
                exchange.close();
            }
        });
        server.start();
        configure(Duration.ofSeconds(3), 1024 * 1024);
    }

    void configure(Duration timeout, int limit) {
        var client = new MlClient("http://127.0.0.1:" + server.getAddress().getPort(),
                Duration.ofSeconds(1), timeout, limit);
        AudioController uploads = new AudioController();
        ReflectionTestUtils.setField(uploads, "audioService", audio);
        mvc = MockMvcBuilders.standaloneSetup(uploads, new AudioAnalysisController(audio, client)).build();
    }

    @AfterEach void teardown() {
        if (server != null) server.stop(0);
        if (executor != null) executor.shutdownNow();
        assertTrue(((java.util.Map<?, ?>) ReflectionTestUtils.getField(audio, "activeAnalyses")).isEmpty());
    }

    @Test void sendsOriginalBytesAndReturnsUnchangedSuccessfulJson() throws Exception {
        mvc.perform(post("/api/songs/analyze/42").param("channel", "1"))
                .andExpect(status().isOk()).andExpect(content().bytes(response))
                .andExpect(jsonPath("$.complete").value(true))
                .andExpect(jsonPath("$.detections.length()").value(0));
        assertArrayEquals(Files.readAllBytes(wav), received);
        assertEquals("audio/wav", contentType);
        assertEquals("recording_id=42&channel=1", query);
        assertEquals(1, calls.get());
    }

    @Test void uploadRetrievalCleaningAndAnalysisShareExternalStorage() throws Exception {
        Path storage = temp.resolve("storage");
        ReflectionTestUtils.setField(audio, "storageRoot", storage);
        when(repository.save(any(Audio.class))).thenAnswer(invocation -> {
            Audio saved = invocation.getArgument(0);
            if (saved.getId() == null) {
                saved.onPrePersist();
                saved.setId(42L);
            }
            when(repository.findById(42L)).thenReturn(Optional.of(saved));
            return saved;
        });
        byte[] original = Files.readAllBytes(wav);
        mvc.perform(multipart("/api/songs/upload")
                        .file(new MockMultipartFile("file", "whale.wav", "audio/wav", original)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(42));
        Path stored = audio.originalFile(42L);
        assertTrue(stored.startsWith(storage.toRealPath().resolve("uploads")));
        assertFalse(stored.startsWith(Path.of("src/main/resources").toAbsolutePath()));
        assertFalse(Files.exists(Path.of("src/main/resources").resolve(storage.toRealPath().relativize(stored))));
        mvc.perform(get("/api/songs/file/42")).andExpect(content().bytes(original));
        Path cleaned = audio.cleanedOutput(audio.getAudioById(42L));
        byte[] cleanBytes = {8, 9};
        try (var cleaner = mockConstruction(AudioCleaner.class, (mock, context) -> {
            assertEquals(stored, context.arguments().get(0));
            assertEquals(cleaned, context.arguments().get(1));
            when(mock.clean()).thenAnswer(invocation -> {
                Files.write(cleaned, cleanBytes);
                return true;
            });
        })) {
            mvc.perform(post("/api/songs/clean/42")).andExpect(status().isOk())
                    .andExpect(jsonPath("$.cleaned").value(true));
            assertEquals(1, cleaner.constructed().size());
        }
        mvc.perform(get("/api/songs/file/42").param("clean", "1"))
                .andExpect(content().bytes(cleanBytes));
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isOk());
        assertArrayEquals(original, received);
    }

    @Test void configuredDefaultStorageIsOutsideResources() throws Exception {
        var properties = new java.util.Properties();
        try (var stream = getClass().getResourceAsStream("/application.properties")) {
            properties.load(stream);
        }
        assertEquals("${WHALESONG_AUDIO_ROOT:./storage}", properties.getProperty("whalesong.audio.storage-root"));
        Audio saved = new Audio();
        saved.setFilepath("/uploads/2000/01/01/");
        saved.onPrePersist();
        assertEquals("/uploads/2000/01/01/", saved.getFilepath());
    }

    @Test void preservesChannelChoiceWithoutAddingDefaultsOrThresholds() throws Exception {
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isOk());
        assertEquals("recording_id=42", query);
        mvc.perform(post("/api/songs/analyze/42").param("downmix", "mean")).andExpect(status().isOk());
        assertEquals("recording_id=42&downmix=mean", query);
    }

    @Test void missingRecordAndFileAre404WithoutCallingMl() throws Exception {
        mvc.perform(post("/api/songs/analyze/99")).andExpect(status().isNotFound());
        Files.delete(wav);
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isNotFound());
        assertEquals(0, calls.get());
    }

    @Test void rejectsInvalidChannelParameters() throws Exception {
        mvc.perform(post("/api/songs/analyze/42").param("channel", "-1")).andExpect(status().isUnprocessableEntity());
        mvc.perform(post("/api/songs/analyze/42").param("channel", "left")).andExpect(status().isUnprocessableEntity());
        mvc.perform(post("/api/songs/analyze/42").param("channel", "0").param("downmix", "mean"))
                .andExpect(status().isUnprocessableEntity());
        assertEquals(0, calls.get());
    }

    @ParameterizedTest @ValueSource(ints = {413, 415, 422, 500, 503})
    void preservesFailureEnvelope(int code) throws Exception {
        status = code;
        response = MlClient.error(code, "request_rejected", "Example failure").getBody();
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().is(code))
                .andExpect(content().bytes(response)).andExpect(jsonPath("$.complete").value(false));
    }

    @ParameterizedTest @ValueSource(strings = {"json", "version", "identity", "complete", "inference", "count", "failure", "coverage", "detection"})
    void rejectsInvalidOrContradictoryResponses(String problem) throws Exception {
        ObjectNode body = (ObjectNode) json.readTree(response);
        switch (problem) {
            case "version" -> body.put("schema_version", "2.0");
            case "identity" -> body.put("recording_id", "99");
            case "complete" -> body.put("complete", false);
            case "inference" -> ((ObjectNode) body.path("prediction_run").path("inference")).put("complete", false);
            case "count" -> ((ObjectNode) body.path("prediction_run")).put("expected_windows", 2);
            case "failure" -> body.put("status", "failed");
            case "coverage" -> ((ObjectNode) body.path("prediction_run").path("inference")).put("source_end_frame", 1000);
            case "detection" -> ((ObjectNode) body.path("detection_run").path("input")).put("status", "failed");
        }
        response = problem.equals("json") ? new byte[]{'{'} : json.writeValueAsBytes(body);
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isBadGateway());
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void timeoutIncludesSlowResponseBodyAndDoesNotRetry(boolean slowBody) throws Exception {
        delay = 1500;
        delayBody = slowBody;
        configure(Duration.ofMillis(300), 1024 * 1024);
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isGatewayTimeout());
        assertEquals(1, calls.get());
    }

    @Test void unavailableServiceIs503() throws Exception {
        server.stop(0);
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isServiceUnavailable());
    }

    @Test void capsResponseSize() throws Exception {
        configure(Duration.ofSeconds(3), 100);
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isBadGateway());
    }

    @Test void truncatedResponseIs502() throws Exception {
        truncate = true;
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.error.code").value("invalid_ml_response"));
        assertEquals(1, calls.get());
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void schemaInvalidCompletedResponseIs502(boolean failure) throws Exception {
        ObjectNode body;
        if (failure) {
            status = 500;
            body = (ObjectNode) json.readTree(MlClient.error(500, "inference_failed", "Partial analysis").getBody());
            body.putObject("coverage");
        } else {
            body = (ObjectNode) json.readTree(response);
            ((ObjectNode) body.at("/predictions/0/classes/0")).remove("score");
        }
        response = json.writeValueAsBytes(body);
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.complete").value(false))
                .andExpect(jsonPath("$.error.code").value("invalid_ml_response"));
    }

    @Test void rejectsTraversalAndNonFiles() throws Exception {
        recording.setFilepath("/uploads/../../../");
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isInternalServerError());
        recording.setFilepath("/uploads/2026/10/11/");
        recording.setRealFilename("../original.wav");
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isInternalServerError());
        recording.setRealFilename("folder.wav");
        Files.createDirectory(wav.resolveSibling("folder.wav"));
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isInternalServerError());
        assertEquals(0, calls.get());
    }

    @Test void rejectsSymlinkEscape() throws Exception {
        Path storage = Files.createDirectory(temp.resolve("storage"));
        Path uploads = Files.createDirectory(storage.resolve("uploads"));
        try {
            Files.createSymbolicLink(uploads.resolve("linked"), wav.getParent());
        } catch (java.io.IOException | UnsupportedOperationException exc) {
            Assumptions.abort("Symbolic links unavailable: " + exc.getMessage());
        }
        ReflectionTestUtils.setField(audio, "storageRoot", storage);
        recording.setFilepath("/uploads/linked/");
        mvc.perform(post("/api/songs/analyze/42")).andExpect(status().isInternalServerError());
        assertEquals(0, calls.get());
    }
}
