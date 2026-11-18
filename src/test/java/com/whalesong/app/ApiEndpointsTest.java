package com.whalesong.app;

import com.whalesong.app.library.Library;

import org.springframework.http.MediaType;

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.whalesong.app.audio.Audio;
import com.whalesong.app.audio.AudioController;
import com.whalesong.app.audio.AudioService;
import com.whalesong.app.library.LibraryController;
import com.whalesong.app.library.LibraryService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.NoSuchElementException;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(controllers = {AudioController.class, LibraryController.class})
@org.springframework.security.test.context.support.WithMockUser
class ApiEndpointsTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private AudioService audioService;

    @MockitoBean
    private LibraryService libraryService;

    @Test
    void songsHomeReturnsHelloWorld() throws Exception {
        mockMvc.perform(get("/api/songs"))
                .andExpect(status().isOk())
                .andExpect(content().string("Hello world!"));
    }

    @Test
    void songsAllReturnsEmptyJsonListWhenNoSongs() throws Exception {
        when(audioService.getAllAudios()).thenReturn(List.of());

        mockMvc.perform(get("/api/songs/all"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void songsAllReturnsTheSongsAsJson() throws Exception {
        Audio audio = new Audio();
        audio.setId(1L);
        audio.setName("humpback.wav");
        when(audioService.getAllAudios()).thenReturn(List.of(audio));

        mockMvc.perform(get("/api/songs/all"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(1))
                .andExpect(jsonPath("$[0].name").value("humpback.wav"));
    }

    @Test
    void unknownAddressReturns404() throws Exception {
        mockMvc.perform(get("/api/does-not-exist"))
                .andExpect(status().isNotFound());
    }

    @Test
    void libraryHomeReturnsAllText() throws Exception {
        mockMvc.perform(get("/api/library"))
                .andExpect(status().isOk())
                .andExpect(content().string("/all"));
    }

    @Test
    void libraryAllReturnsEmptyJsonList() throws Exception {
        when(libraryService.getAllLibraries()).thenReturn(List.of());

        mockMvc.perform(get("/api/library/all"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void CreateLibraryReturnsCreatedLibrary() throws Exception {
        Library library = new Library();
        library.setId(2L);
        library.setName("Marine Mammal Recordings");

        when(libraryService.createLibrary("Marine Mammal Recordings"))
                .thenReturn(library);

        mockMvc.perform(post("/api/libraries")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name" : "Marine Mammal Recordings"}
                                """))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.id").value(2))
                        .andExpect(jsonPath("$.name").value("Marine Mammal Recordings"));
        verify(libraryService).createLibrary("Marine Mammal Recordings");
    }

    @Test
    void CreateLibraryRejectsEmptyName() throws Exception {
        doThrow(new IllegalArgumentException("Library name cannot be empty"))
                .when(libraryService).createLibrary("");

        mockMvc.perform(post("/api/libraries")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name": ""}
                                """))
                .andExpect(status().isBadRequest());
        verify(libraryService).createLibrary("");
    }

    @Test
    void RenameLibraryReturnsUpdatedLibrary() throws Exception {
        Library library = new Library();
        library.setId(2L);
        library.setName("Ocean Sounds");

        when(libraryService.renameLibrary(2L, "Ocean Sounds"))
                .thenReturn(library);
        
        mockMvc.perform(put("/api/libraries/2")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name": "Ocean Sounds"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(2))
                .andExpect(jsonPath("$.name").value("Ocean Sounds"));

        verify(libraryService).renameLibrary(2L, "Ocean Sounds");
    }

    @Test
    void RenameLibraryRejectsEmptyName() throws Exception {
        when(libraryService.renameLibrary(2L, ""))
                .thenThrow(new IllegalArgumentException(
                        "Library name cannot be empty"));
        
        mockMvc.perform(put("/api/libraries/2")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name": ""}
                                """))
                .andExpect(status().isBadRequest());
        
        verify(libraryService).renameLibrary(2L, "");
    }

    @Test
    void RenameLibraryWhenLibraryNotFound() throws Exception {
        when(libraryService.renameLibrary(99999L, "Ocean Archive"))
                .thenThrow(new NoSuchElementException(
                        "Library not found: 99999"));

        mockMvc.perform(put("/api/libraries/99999")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name": "Ocean Archive"}
                                """))
                .andExpect(status().isNotFound());
        
        verify(libraryService).renameLibrary(99999L, "Ocean Archive");
    }

    @Test
    void RetrieveLibraryByIdReturnsLibrary() throws Exception {
        Library library = new Library();
        library.setId(2L);
        library.setName("Ocean Sounds");

        when(libraryService.getLibraryById(2L))
                .thenReturn(library);
        
        mockMvc.perform(get("/api/libraries/2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(2))
                .andExpect(jsonPath("$.name").value("Ocean Sounds"));

        verify(libraryService).getLibraryById(2L);
    }

    @Test
    void RetrieveLibrarySongsReturnsAssoicatedRecordings() throws Exception {
        Audio audio = new Audio();
        audio.setId(4L);
        audio.setName("Minke_Whale.wav");

        when(libraryService.getLibrarySongs(2L))
                .thenReturn(List.of(audio));
        
        mockMvc.perform(get("/api/libraries/2/songs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(4))
                .andExpect(jsonPath("$[0].name").value("Minke_Whale.wav"));

        verify(libraryService).getLibrarySongs(2L);
    }

    @Test
    void RetrieveLibraySongReturnsEmptyList() throws Exception {
        when(libraryService.getLibrarySongs(2L))
                .thenReturn(List.of());
        
        mockMvc.perform(get("/api/libraries/2/songs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
        
        verify(libraryService).getLibrarySongs(2L);
    }

    @Test
    void RetrieveLibraryByIdWhenNotFoundReturns404() throws Exception {
        when(libraryService.getLibraryById(99999L))
                .thenThrow(new NoSuchElementException(
                        "Library not found: 99999"));
        
        mockMvc.perform(get("/api/libraries/99999"))
                .andExpect(status().isNotFound());

        verify(libraryService).getLibraryById(99999L);
    }

    @Test
    void RetrieveLibrarySongsWhenNotFound() throws Exception {
        when(libraryService.getLibrarySongs(99999L))
                .thenThrow(new NoSuchElementException(
                        "Library not found: 99999"));

        mockMvc.perform(get("/api/libraries/99999/songs"))
                .andExpect(status().isNotFound());
        
        verify(libraryService).getLibrarySongs(99999L);
    }

    @Test
    void DeleteLibraryReturns204() throws Exception {
        mockMvc.perform(delete("/api/libraries/2"))
                .andExpect(status().isNoContent());

        verify(libraryService).deleteLibrary(2L);
    }

    @Test
    void DeleteLibraryReturns404() throws Exception {
        doThrow(new NoSuchElementException("Library not found: 99999"))
                .when(libraryService).deleteLibrary(99999L);
        
        mockMvc.perform(delete("/api/libraries/99999"))
                .andExpect(status().isNotFound());

        verify(libraryService).deleteLibrary(99999L);
    }
}
