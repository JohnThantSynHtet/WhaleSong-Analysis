package com.whalesong.app.audio;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(properties = "whalesong.audio.storage-root=./storage/coordination-tests")
class AudioCoordinationTransactionTest {
    @Autowired AudioService service;
    @Autowired AudioRepository repository;
    @Autowired PlatformTransactionManager transactions;

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void reservationFollowsRealTransactionCompletion(boolean rollback) throws Exception {
        String filename = UUID.randomUUID() + ".wav";
        Path original = service.uploadDirectory("2099/01/01").resolve(filename);
        Path cleaned = original.resolveSibling(filename.replace(".wav", "_cleaned.wav"));
        Files.write(original, new byte[]{1, 2, 3});
        Files.write(cleaned, new byte[]{4});
        Audio audio = new Audio();
        audio.setName("transaction test");
        audio.setFilepath("/uploads/2099/01/01/");
        audio.setRealFilename(filename);
        audio.setOriginalFilename(filename);
        long id = repository.save(audio).getId();
        var transaction = new TransactionTemplate(transactions);
        var recoveryFinished = new AtomicBoolean();
        try {
            transaction.executeWithoutResult(status -> {
                service.deleteAudio(id);
                assertFalse(Files.exists(original));
                assertEquals(409, assertThrows(ResponseStatusException.class,
                    () -> service.beginAnalysis(id)).getStatusCode().value());
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCompletion(int completion) {
                        recoveryFinished.set(Files.exists(original) == rollback && Files.exists(cleaned) == rollback);
                    }
                });
                if (rollback) status.setRollbackOnly();
            });
            assertTrue(recoveryFinished.get());
            assertEquals(rollback, repository.existsById(id));
            if (rollback) {
                assertArrayEquals(new byte[]{1, 2, 3}, Files.readAllBytes(original));
                assertArrayEquals(new byte[]{4}, Files.readAllBytes(cleaned));
                assertEquals(original.toRealPath(), service.beginAnalysis(id));
                service.endAnalysis(id);
                service.deleteAudio(id);
            }
            assertEquals(404, assertThrows(ResponseStatusException.class,
                () -> service.beginAnalysis(id)).getStatusCode().value());
            assertEquals(404, assertThrows(ResponseStatusException.class,
                () -> service.deleteAudio(id)).getStatusCode().value());
        } finally {
            repository.deleteById(id);
            Files.deleteIfExists(original);
            Files.deleteIfExists(cleaned);
        }
    }
}
