package com.whalesong.app.library;

import com.whalesong.app.audio.Audio;
import com.whalesong.app.audio.AudioRepository;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class LibraryServiceTest {

    @Mock 
    private LibraryRepository libraryRepository;

    @Mock
    private AudioRepository audioRepository;

    @InjectMocks
    private LibraryService libraryService;

    private Library library;

    @BeforeEach
    void setUp() {
        library = new Library();
        library.setId(2L);
        library.setName("Ocean Sounds");
    }

    @Test
    void DeleteEmptyLibrary() {
        when(libraryRepository.findById(2L))
                .thenReturn(Optional.of(library));
        
        when(audioRepository.findByLibraryId(2L))
                .thenReturn(List.of());

        libraryService.deleteLibrary(2L);

        verify(libraryRepository).delete(library);
        verify(audioRepository).saveAll(List.of());
    }

    @Test
    void DeleteLibraryPreservesRecordings() {
        Audio audio = new Audio();
        audio.setId(4L);
        audio.setName("Minke_Whale.wav");
        audio.setLibrary(library);

        when(libraryRepository.findById(2L))
                .thenReturn(Optional.of(library));

        when(audioRepository.findByLibraryId(2L))
                .thenReturn(List.of(audio));

        libraryService.deleteLibrary(2L);

        assertNull(audio.getLibrary());

        verify(audioRepository).saveAll(List.of(audio));
        verify(audioRepository, never()).delete(audio);

        verify(libraryRepository).delete(library);
    }
}