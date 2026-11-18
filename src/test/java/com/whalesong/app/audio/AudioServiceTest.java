package com.whalesong.app.audio;

import com.whalesong.app.AudioAnalyzer.AudioAnalyzerRepository;
import com.whalesong.app.library.LibraryRepository;

import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AudioServiceTest {

    private AudioService service;
    private AudioRepository repository;

    @TempDir
    Path tempDir;

    @BeforeEach
    void setUp() {
        service = new AudioService();
        repository = mock(AudioRepository.class);
        ReflectionTestUtils.setField(service, "audioRepository", repository);

        LibraryRepository libraryRepository = mock(LibraryRepository.class);
        ReflectionTestUtils.setField(service, "libraryRepository", libraryRepository);

        ReflectionTestUtils.setField(service, "storageRoot", tempDir);

        AudioAnalyzerRepository analysisRepository = mock(AudioAnalyzerRepository.class);
        ReflectionTestUtils.setField(service, "audioAnalyzerRepository", analysisRepository);

    }

    @Test
    void moveAudioUpdatesLibrary() {
        Audio audio = new Audio();
        audio.setId(1L);

        com.whalesong.app.library.Library destination =
            new com.whalesong.app.library.Library();
        destination.setId(2L);

        when(repository.findById(1L))
            .thenReturn(java.util.Optional.of(audio));

        LibraryRepository libraryRepository =
            (LibraryRepository) ReflectionTestUtils.getField(
                service, "libraryRepository"
            );

        when(libraryRepository.findById(2L))
            .thenReturn(java.util.Optional.of(destination));

        when(repository.save(audio)).thenReturn(audio);

        Audio result = service.moveAudio(1L, 2L);

        assertSame(destination, result.getLibrary());
        assertNotNull(result.getUpdatedOn());
        verify(repository).save(audio);
    }

    @Test
    void moveRejectsMissingRecording() {
        when(repository.findById(99L))
            .thenReturn(java.util.Optional.empty());

        ResponseStatusException exception = assertThrows(
            ResponseStatusException.class,
            () -> service.moveAudio(99L, 2L)
        );

        assertEquals(HttpStatus.NOT_FOUND, exception.getStatusCode());
        verify(repository, never()).save(any(Audio.class));
    }

    @Test
    void moveRejectsMissingDestinationLibrary() {
        Audio audio = new Audio();
        audio.setId(1L);

        when(repository.findById(1L))
            .thenReturn(java.util.Optional.of(audio));

        ResponseStatusException exception = assertThrows(
            ResponseStatusException.class,
            () -> service.moveAudio(1L, 99L)
        );

        assertEquals(HttpStatus.NOT_FOUND, exception.getStatusCode());
        verify(repository, never()).save(any(Audio.class));
    }

    @Test
    void moveRejectsNullDestinationLibraryId() {
        ResponseStatusException exception = assertThrows(
            ResponseStatusException.class,
            () -> service.moveAudio(1L, null)
        );

        assertEquals(HttpStatus.BAD_REQUEST, exception.getStatusCode());
        verify(repository, never()).save(any(Audio.class));
    }

    @Test
    void renameRejectsBlankName() {
        Audio audio = new Audio();
        audio.setId(1L);
        audio.setName("Original");

        when(repository.findById(1L))
            .thenReturn(java.util.Optional.of(audio));

        ResponseStatusException exception = assertThrows(
            ResponseStatusException.class,
            () -> service.renameAudio(1L, "    ")
        );

        assertEquals(HttpStatus.BAD_REQUEST, exception.getStatusCode());
        verify(repository, never()).save(any(Audio.class));
    }

    @Test
    void renameRejectsMissingRecording() {
        when(repository.findById(99L))
            .thenReturn(java.util.Optional.empty());

        ResponseStatusException exception = assertThrows(
            ResponseStatusException.class,
            () -> service.renameAudio(99L, "New Name")
        );

        assertEquals(HttpStatus.NOT_FOUND, exception.getStatusCode());
    }

    @Test
    void deleteRejectsMissingRecording() {
        when(repository.findById(99L))
            .thenReturn(java.util.Optional.empty());

        ResponseStatusException exception = assertThrows(
            ResponseStatusException.class,
            () -> service.deleteAudio(99L)
        );

        assertEquals(HttpStatus.NOT_FOUND, exception.getStatusCode());
        verify(repository, never()).delete(any(Audio.class));
    }

    @Test
    void deleteRejectsRecordReferencedByAnalysis() {
        Audio audio = new Audio();
        audio.setId(6L);

        AudioAnalyzerRepository analysisRepository =
            mock(AudioAnalyzerRepository.class);

        ReflectionTestUtils.setField(
            service, "audioAnalyzerRepository", analysisRepository
        );

        when(repository.findById(6L))
            .thenReturn(java.util.Optional.of(audio));

        when(analysisRepository.existsByAudio_Id(6L))
            .thenReturn(true);

        ResponseStatusException exception = assertThrows(
            ResponseStatusException.class,
            () -> service.deleteAudio(6L)
        );

        assertEquals(HttpStatus.CONFLICT, exception.getStatusCode());
        verify(repository, never()).delete(any(Audio.class));
    }

    @Test
    void deleteRemovesRecording() throws Exception {
        Audio audio = new Audio();
        audio.setId(10L);
        audio.setFilepath("/uploads/test/");
        audio.setRealFilename("10.wav");

        when(repository.findById(10L))
            .thenReturn(java.util.Optional.of(audio));

        Path uploadDir = tempDir.resolve("uploads/test");
        Files.createDirectories(uploadDir);

        Path wavFile = uploadDir.resolve("10.wav");
        Files.write(wavFile, new byte[] {1,2,3});

        TransactionSynchronizationManager.initSynchronization();

        try {
            service.deleteAudio(10L);

            verify(repository).delete(audio);
            verify(repository).flush();

            assertFalse(Files.exists(wavFile));

            for (TransactionSynchronization synchronization :
                    TransactionSynchronizationManager.getSynchronizations()) {
                synchronization.afterCompletion(
                    TransactionSynchronization.STATUS_COMMITTED
                );
            }
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }
}