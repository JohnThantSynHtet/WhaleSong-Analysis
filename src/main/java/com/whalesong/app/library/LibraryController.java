package com.whalesong.app.library;

import com.whalesong.app.audio.Audio;
import com.whalesong.app.audio.AudioService;

import com.whalesong.app.user.User;
import com.whalesong.app.user.UserRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;


@RestController
@RequestMapping({"/api/library", "/api/libraries"})
public class LibraryController {
    @Autowired
    private LibraryService libraryService;
    @GetMapping
    public String Home() {
        return "/all";
    }

    final private UserRepository userRepository;

    LibraryController(UserRepository userRepository) {
        this.userRepository = userRepository;
    }

    /**
     * Gets list of all libraries found
     */
    @GetMapping("/all")
    public List<Library> getAllLibraries(@AuthenticationPrincipal UserDetails currentUser) {
        return libraryService.getAllUserOwnedLibraries(currentUser.getUsername());
    }

    /**
     * Retrieve library by ID
     */
    @GetMapping("/{id}")
    public Library getLibraryById(@PathVariable Long id) {
        try {
            return libraryService.getLibraryById(id);
        } catch (java.util.NoSuchElementException e) {
            throw new ResponseStatusException(
                HttpStatus.NOT_FOUND, e.getMessage());
        }
    }

    /**
     * Retrieve all recordings that are assoicated with that library
     */
    @GetMapping("/{id}/songs")
    public List<Audio> getLibrarySongs(@PathVariable Long id) {
        try {
            return libraryService.getLibrarySongs(id);
        } catch (java.util.NoSuchElementException e) {
            throw new ResponseStatusException(
                HttpStatus.NOT_FOUND, e.getMessage());
        }
    }

    /**
     * Create a new library
     */
    @PostMapping
    public Library createLibrary(@AuthenticationPrincipal UserDetails currentUser, @RequestBody CreateLibraryRequest request) {
        try {
            Optional<User> optionalUser = userRepository.findByUsername(currentUser.getUsername());

            assert optionalUser.isPresent();

            return libraryService.createLibrary(currentUser.getUsername(), request.name());
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
    }

    /**
     * Create a new library
     */
    @PutMapping("/{id}")
    public Library renameLibrary(
            @PathVariable Long id,
            @RequestBody CreateLibraryRequest request) {
        try {
            return libraryService.renameLibrary(id, request.name());
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        } catch (java.util.NoSuchElementException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, e.getMessage());
        }
    }

    /**
     * Delete a new library while preserving its audio recordings
     */
    @DeleteMapping("/{id}")
    @org.springframework.web.bind.annotation.ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteLibrary(@PathVariable Long id) {
        try {
            libraryService.deleteLibrary(id);
        } catch (java.util.NoSuchElementException e) {
            throw new ResponseStatusException(
                HttpStatus.NOT_FOUND, e.getMessage());
        }
    }    

    /**
     * Removes song from library, not database
     */
    @Autowired
    private AudioService audioService;

    @DeleteMapping("/remove-song/{id}")
    public Audio removeSong(@PathVariable Long id) {
        return audioService.removeAudioFromLibrary(id);
    }

    /**
     * Adds song to library
     */
    @PostMapping("/add-song/{id}")
    public Audio addSong(
            @PathVariable Long id,
            @RequestBody LibrarySongRequest request) {
        return audioService.moveAudio(id, request.libraryId());
    }

    /**
     * Moves song to library
     */
    @PutMapping("/move-song/{id}")
    public Audio moveSong(
            @PathVariable Long id,
            @RequestBody LibrarySongRequest request) {
        return audioService.moveAudio(id, request.libraryId());
    }
    
    public record LibrarySongRequest(Long libraryId) {}
    public record CreateLibraryRequest(String name) {}
}
