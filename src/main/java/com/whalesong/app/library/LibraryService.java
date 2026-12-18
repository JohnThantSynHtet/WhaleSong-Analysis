package com.whalesong.app.library;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import com.whalesong.app.audio.Audio;
import com.whalesong.app.audio.AudioRepository;

import java.util.ArrayList;
import java.util.List;
import java.util.NoSuchElementException;

@Service
public class LibraryService {
    @Autowired
    private LibraryRepository libraryRepository;

    @Autowired
    private AudioRepository audioRepository;

    public List<Library> getAllLibraries() {
        return libraryRepository.findAll();
    }

    public List<Library> getAllUserOwnedLibraries(String username) {
        return libraryRepository.findAllByOwner(username);
    }

    public Library createLibrary(String username, String name) {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("Library name cannot be empty");
        }

        Library library = new Library();
        library.setName(name.trim());
        library.setOwner(username);

        return libraryRepository.save(library);
    }

    public Library renameLibrary(Long id, String name) {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("Library name cannot be empty");
        }

        Library library = libraryRepository.findById(id)
                .orElseThrow(() -> new java.util.NoSuchElementException(
                        "Library not found: " + id));

        library.setName(name.trim());

        return libraryRepository.save(library);
    }

    public Library getLibraryById(Long id) {
        return libraryRepository.findById(id)
                .orElseThrow(() -> new NoSuchElementException(
                    "Library not found: " + id));
    }

    public List<Audio> getLibrarySongs(Long id) {
        getLibraryById(id);
        
        return audioRepository.findByLibraryId(id);
    }

    @org.springframework.transaction.annotation.Transactional
    public void deleteLibrary(Long id) {
        Library library = getLibraryById(id);

        List<Audio> recordings = audioRepository.findByLibraryId(id);

        for (Audio recording : recordings) {
            recording.setLibrary(null);
        }

        audioRepository.saveAll(recordings);
        libraryRepository.delete(library);
    }
}
