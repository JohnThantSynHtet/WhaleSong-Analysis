package com.whalesong.app.audio;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AudioControllerTest {

    private AudioController controller;
    private AudioService audioService;

    @TempDir
    Path tempDir;

    @BeforeEach
    void setUp() {
        controller = new AudioController();
        audioService = mock(AudioService.class);
        ReflectionTestUtils.setField(controller, "audioService", audioService);
    }

    private Audio makeAudio() {
        Audio audio = new Audio();
        audio.setRealFilename("abc.wav");
        audio.setFilepath("/uploads/2026/10/10/");
        audio.setCleaned(false);
        return audio;
    }

    @Test
    void homeSaysHelloWorld() {
        assertEquals("Hello world!", controller.Home());
    }

    @Test
    void getAllAudiosReturnsTheList() {
        List<Audio> audios = List.of(makeAudio(), makeAudio());
        when(audioService.getAllAudios()).thenReturn(audios);
        assertEquals(2, controller.getAllAudios().size());
    }

    @Test
    void getSongFileReturnsOriginalFile() throws Exception {
        Path wav = Files.createFile(tempDir.resolve("abc.wav"));
        when(audioService.originalFile(1L)).thenReturn(wav);
        FileSystemResource file = (FileSystemResource) controller.getSongFile(1L, false);
        assertEquals("abc.wav", file.getFilename());
    }

    @Test
    void getSongFileReturnsCleanedFile() throws Exception {
        Path wav = Files.createFile(tempDir.resolve("abc_cleaned.wav"));
        when(audioService.cleanedFile(1L)).thenReturn(wav);
        FileSystemResource file = (FileSystemResource) controller.getSongFile(1L, true);
        assertEquals("abc_cleaned.wav", file.getFilename());
    }

    @Test
    void getSongFileThrowsWhenNotFound() {
        when(audioService.originalFile(99L)).thenThrow(new ResponseStatusException(HttpStatus.NOT_FOUND));
        assertThrows(ResponseStatusException.class, () -> controller.getSongFile(99L, false));
    }

    @Test
    void uploadRejectsNonWav() {
        MockMultipartFile mp3 = new MockMultipartFile("file", "song.mp3", "audio/mpeg", new byte[]{1});
        assertThrows(Error.class, () -> controller.uploadAudio(mp3, null));
    }

    @Test
    void cleanThrowsWhenNotFound() {
        when(audioService.getAudioById(5L)).thenReturn(null);
        assertThrows(Error.class, () -> controller.cleanAudio(5L));
    }

    @Test
    void cleanSkipsWhenAlreadyCleaned() {
        Audio audio = makeAudio();
        audio.setCleaned(true);
        when(audioService.getAudioById(1L)).thenReturn(audio);
        when(audioService.save(audio)).thenReturn(audio);
        assertTrue(controller.cleanAudio(1L).getCleaned());
    }

    @Test
    void renameAudioUpdatesRecordingName() {
        Audio audio = makeAudio();
        audio.setId(1L); 
        audio.setName("Humpback Whale Recording");

        when(audioService.renameAudio(1L, "Humpback Whale Recording"))
            .thenReturn(audio);

        Audio result = controller.renameAudio(
            1L,
            new AudioController.RenameAudioRequest("Humpback Whale Recording")
        );

        assertEquals("Humpback Whale Recording", result.getName());
        assertEquals(1L, result.getId());
    }
}
