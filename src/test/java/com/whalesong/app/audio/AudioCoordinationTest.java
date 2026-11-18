package com.whalesong.app.audio;

import com.whalesong.app.AudioAnalyzer.AudioAnalyzerRepository;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.ResponseEntity;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AudioCoordinationTest {
    @TempDir Path root;
    AudioService service;
    AudioRepository repository;
    MlClient ml;
    AudioAnalysisController controller;
    ExecutorService workers;
    Path original;

    @BeforeEach void setup() throws Exception {
        service = new AudioService();
        repository = mock(AudioRepository.class);
        ReflectionTestUtils.setField(service, "audioRepository", repository);
        ReflectionTestUtils.setField(service, "audioAnalyzerRepository", mock(AudioAnalyzerRepository.class));
        ReflectionTestUtils.setField(service, "storageRoot", root);
        original = recording(1L);
        recording(2L);
        ml = mock(MlClient.class);
        controller = new AudioAnalysisController(service, ml);
        workers = Executors.newFixedThreadPool(2);
    }

    Path recording(long id) throws Exception {
        Audio audio = new Audio();
        audio.setId(id);
        audio.setFilepath("/uploads/test/");
        audio.setRealFilename(id + ".wav");
        when(repository.findById(id)).thenReturn(Optional.of(audio));
        Path file = root.resolve("uploads/test/" + id + ".wav");
        Files.createDirectories(file.getParent());
        return Files.write(file, new byte[]{1, 2, 3});
    }

    @AfterEach void cleanup() throws Exception {
        workers.shutdownNow();
        assertTrue(workers.awaitTermination(5, TimeUnit.SECONDS));
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    void conflict(Runnable action) {
        assertEquals(409, assertThrows(ResponseStatusException.class, action::run).getStatusCode().value());
    }

    void noReservations() {
        assertTrue(((Map<?, ?>) ReflectionTestUtils.getField(service, "activeAnalyses")).isEmpty());
        assertTrue(((Set<?>) ReflectionTestUtils.getField(service, "deletingRecordings")).isEmpty());
    }

    static void await(CountDownLatch latch) throws InterruptedException {
        assertTrue(latch.await(5, TimeUnit.SECONDS), "Concurrent operation did not reach its checkpoint");
    }

    @Test void analysisWinsAndDifferentRecordingCanBeDeleted() throws Exception {
        var started = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        var result = ResponseEntity.ok(new byte[]{7});
        when(ml.analyze(original.toRealPath(), 1L, 0, null)).thenAnswer(call -> {
            started.countDown();
            await(finish);
            return result;
        });
        var analysis = workers.submit(() -> controller.analyze(1L, 0, null));
        try {
            await(started);
            conflict(() -> service.deleteAudio(1L));
            assertArrayEquals(new byte[]{1, 2, 3}, Files.readAllBytes(original));
            TransactionSynchronizationManager.initSynchronization();
            service.deleteAudio(2L);
            TransactionSynchronizationManager.getSynchronizations().forEach(
                callback -> callback.afterCompletion(TransactionSynchronization.STATUS_COMMITTED));
            TransactionSynchronizationManager.clearSynchronization();
            assertFalse(Files.exists(root.resolve("uploads/test/2.wav")));
        } finally {
            finish.countDown();
        }
        assertSame(result, analysis.get(5, TimeUnit.SECONDS));
        noReservations();
    }

    @Test void multipleAnalysesRemainProtectedUntilBothFinish() throws Exception {
        var started = new CountDownLatch(2);
        var firstFinish = new CountDownLatch(1);
        var secondFinish = new CountDownLatch(1);
        var firstReturned = new CountDownLatch(1);
        var calls = new AtomicInteger();
        when(ml.analyze(any(), eq(1L), any(), any())).thenAnswer(call -> {
            int index = calls.getAndIncrement();
            started.countDown();
            await(index == 0 ? firstFinish : secondFinish);
            return ResponseEntity.ok(new byte[0]);
        });
        Callable<Void> request = () -> {
            controller.analyze(1L, 0, null);
            firstReturned.countDown();
            return null;
        };
        var one = workers.submit(request);
        var two = workers.submit(request);
        try {
            await(started);
            conflict(() -> service.deleteAudio(1L));
            firstFinish.countDown();
            await(firstReturned);
            conflict(() -> service.deleteAudio(1L));
        } finally {
            firstFinish.countDown();
            secondFinish.countDown();
        }
        one.get(5, TimeUnit.SECONDS);
        two.get(5, TimeUnit.SECONDS);
        noReservations();
    }

    @Test void deletionWinsBeforeDatabaseLookupAndHoldsUntilCompletion() throws Exception {
        var deleting = new CountDownLatch(1);
        var proceed = new CountDownLatch(1);
        Audio audio = repository.findById(1L).orElseThrow();
        when(repository.findById(1L)).thenAnswer(call -> {
            deleting.countDown();
            await(proceed);
            return Optional.of(audio);
        });
        var deletion = workers.submit(() -> {
            TransactionSynchronizationManager.initSynchronization();
            try {
                service.deleteAudio(1L);
                conflict(() -> controller.analyze(1L, 0, null));
                when(repository.findById(1L)).thenReturn(Optional.empty());
                var callbacks = TransactionSynchronizationManager.getSynchronizations();
                callbacks.get(0).afterCompletion(TransactionSynchronization.STATUS_COMMITTED);
                conflict(() -> controller.analyze(1L, 0, null));
                callbacks.get(1).afterCompletion(TransactionSynchronization.STATUS_COMMITTED);
            } finally {
                TransactionSynchronizationManager.clearSynchronization();
            }
        });
        try {
            await(deleting);
            conflict(() -> controller.analyze(1L, 0, null));
            conflict(() -> service.deleteAudio(1L));
            assertNotNull(service.beginAnalysis(2L));
            service.endAnalysis(2L);
        } finally {
            proceed.countDown();
        }
        deletion.get(5, TimeUnit.SECONDS);
        assertEquals(404, assertThrows(ResponseStatusException.class,
            () -> controller.analyze(1L, 0, null)).getStatusCode().value());
        verifyNoInteractions(ml);
        noReservations();
    }

    @Test void rollbackRestoresFilesBeforeReleasingDeletion() throws Exception {
        Path cleaned = original.resolveSibling("1_cleaned.wav");
        Files.write(cleaned, new byte[]{4});
        TransactionSynchronizationManager.initSynchronization();
        service.deleteAudio(1L);
        assertFalse(Files.exists(original));
        var callbacks = TransactionSynchronizationManager.getSynchronizations();
        conflict(() -> controller.analyze(1L, 0, null));
        callbacks.get(0).afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK);
        assertArrayEquals(new byte[]{1, 2, 3}, Files.readAllBytes(original));
        assertArrayEquals(new byte[]{4}, Files.readAllBytes(cleaned));
        conflict(() -> controller.analyze(1L, 0, null));
        callbacks.get(1).afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK);
        assertEquals(original.toRealPath(), service.beginAnalysis(1L));
        service.endAnalysis(1L);
        noReservations();
    }

    @Test void filesystemFailureRestoresOriginalAndReleasesAtTransactionCompletion() throws Exception {
        Files.createDirectory(original.resolveSibling("1_cleaned.wav"));
        TransactionSynchronizationManager.initSynchronization();
        assertEquals(500, assertThrows(ResponseStatusException.class,
            () -> service.deleteAudio(1L)).getStatusCode().value());
        assertArrayEquals(new byte[]{1, 2, 3}, Files.readAllBytes(original));
        conflict(() -> controller.analyze(1L, 0, null));
        TransactionSynchronizationManager.getSynchronizations().forEach(
            callback -> callback.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
        service.beginAnalysis(1L);
        service.endAnalysis(1L);
        noReservations();
    }

    @Test void errorsTimeoutResponsesAndMissingFilesReleaseAnalysis() throws Exception {
        var timeout = MlClient.error(504, "ml_timeout", "Timed out");
        when(ml.analyze(any(), eq(1L), any(), any())).thenReturn(timeout);
        assertSame(timeout, controller.analyze(1L, 0, null));
        noReservations();
        when(ml.analyze(any(), eq(1L), any(), any())).thenThrow(new IllegalStateException("Failed"));
        assertThrows(IllegalStateException.class, () -> controller.analyze(1L, 0, null));
        noReservations();
        Files.delete(original);
        assertEquals(404, assertThrows(ResponseStatusException.class,
            () -> controller.analyze(1L, 0, null)).getStatusCode().value());
        noReservations();
    }
}
