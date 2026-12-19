package com.whalesong.app.audio;

import com.whalesong.app.AudioAnalyzer.AudioAnalyzerRepository;
import com.whalesong.app.library.Library;
import com.whalesong.app.library.LibraryRepository;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.*;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.LinkOption;
import java.io.IOException;

// This is not merged correctly!!
// TODO: fix deleteAudio.
//

@Service
public class AudioService {
    @Autowired
    private AudioRepository audioRepository;

    @Autowired
    private AudioAnalyzerRepository audioAnalyzerRepository;

    @Autowired
    private LibraryRepository libraryRepository;

    @Value("${whalesong.audio.storage-root:./storage}")
    private Path storageRoot;

    private final Map<Long, Integer> activeAnalyses = new HashMap<>();
    private final Set<Long> deletingRecordings = new HashSet<>();

    public Path beginAnalysis(Long id) {
        synchronized (activeAnalyses) {
            if (deletingRecordings.contains(id)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Recording is being deleted");
            }
            activeAnalyses.merge(id, 1, Integer::sum);
        }
        try {
            return originalFile(id);
        } catch (RuntimeException | Error e) {
            endAnalysis(id);
            throw e;
        }
    }

    public void endAnalysis(Long id) {
        synchronized (activeAnalyses) {
            int count = activeAnalyses.get(id);
            if (count == 1) activeAnalyses.remove(id);
            else activeAnalyses.put(id, count - 1);
        }
    }

    public Path originalFile(Long id) {
        return resolveFile(getAudioById(id), false, true);
    }

    public Path cleanedFile(Long id) {
        return resolveFile(getAudioById(id), true, true);
    }

    public Path cleanedOutput(Audio audio) {
        return resolveFile(audio, true, false);
    }

    public Path uploadDirectory(String date) throws IOException {
        Files.createDirectories(storageRoot.toAbsolutePath().normalize());
        Path root = storageRoot.toRealPath();
        Path directory = root;
        // Check each existing parent before creating anything beneath it.
        for (String part : ("uploads/" + date).split("/")) {
            if (!part.matches("uploads|[0-9]+")) throw new IOException("Invalid upload date");
            directory = directory.resolve(part);
            if (!Files.exists(directory, LinkOption.NOFOLLOW_LINKS)) Files.createDirectories(directory);
            directory = directory.toRealPath();
            if (!directory.startsWith(root) || !Files.isDirectory(directory)) {
                throw new IOException("Upload directory escapes storage root");
            }
        }
        return directory;
    }

    private Path resolveFile(Audio audio, boolean cleaned, boolean mustExist) {
        try {
            String directory = audio.getFilepath();
            String filename = audio.getRealFilename();
            if (directory == null || !directory.startsWith("/uploads/") || filename == null
                    || !filename.matches("[a-zA-Z0-9_-]+\\.wav")) {
                throw new IOException("Invalid stored path");
            }
            if (cleaned) filename = filename.substring(0, filename.length() - 4) + "_cleaned.wav";
            Path root = storageRoot.toAbsolutePath().normalize().toRealPath();
            Path file = root.resolve(directory.substring(1)).resolve(filename).normalize();
            if (!file.startsWith(root)) {
                throw new IOException("Stored path escapes storage root");
            }
            // Resolve links too; a lexical prefix check alone isn't enough.
            if (!mustExist && !Files.exists(file, LinkOption.NOFOLLOW_LINKS)) {
                Path parent = file.getParent().toRealPath();
                if (!parent.startsWith(root)) throw new IOException("Stored path escapes storage root");
                return parent.resolve(file.getFileName());
            }
            file = file.toRealPath();
            if (!file.startsWith(root) || !Files.isRegularFile(file) || !Files.isReadable(file)) {
                throw new IOException("Stored file is unsafe or unreadable");
            }
            return file;
        } catch (NoSuchFileException exc) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Stored WAV not found");
        } catch (IOException | IllegalArgumentException | SecurityException exc) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Stored WAV is unavailable");
        }
    }

    public List<Audio> getAllAudios() {
        return audioRepository.findAll();
    }

    public Audio save(Audio audio) {
        return audioRepository.save(audio);
    }

    public boolean audioHashAndUsernameExists(String sha256Hash, String username) {
        return audioRepository.existsAudioBySha256HashAndUploadedBy(sha256Hash, username);
    }

    public boolean audioHashExists(String sha256Hash) {
        return audioRepository.existsBySha256Hash(sha256Hash);
    }

    public Audio getAudioById(Long id) {
        return audioRepository.findById(id).orElseThrow(() ->
                new ResponseStatusException(HttpStatus.NOT_FOUND, "Recording not found"));
    }

    public Audio renameAudio(Long id, String newName) {
        if (newName == null || newName.isBlank() || newName.trim().length() > 255) {
            throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST,
                "Recording name must contain 1-255 characters"
            );
        }

        Audio audio = getAudioById(id);
        audio.setName(newName.trim());
        audio.setUpdatedOn(new java.util.Date());

        return audioRepository.save(audio);
    }

    @Transactional
    public Audio moveAudio(Long audioId, Long destinationLibraryId) {
        if (destinationLibraryId == null) {
            throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST,
                "Destination library ID is required"
            );
        }

        Audio audio = getAudioById(audioId);

        Library destinationLibrary = libraryRepository.findById(destinationLibraryId)
            .orElseThrow(() -> new ResponseStatusException(
                HttpStatus.NOT_FOUND,
                "Destination library not found"
            ));

        audio.setLibrary(destinationLibrary);
        audio.setUpdatedOn(new java.util.Date());

        return audioRepository.save(audio);
    }

    @Transactional
    public Audio removeAudioFromLibrary(Long audioId) {
        Audio audio = getAudioById(audioId);

        audio.setLibrary(null);
        audio.setUpdatedOn(new java.util.Date());

        return audioRepository.save(audio);
    }

    private void restoreFile(Path backup, Path original) {
        try {
            if (Files.exists(backup, LinkOption.NOFOLLOW_LINKS)) {
                if (Files.exists(original, LinkOption.NOFOLLOW_LINKS)) {
                    throw new IOException(
                            "File already exists during recovery: " + original
                    );
                }

                Files.move(backup, original);
            }
        } catch (IOException e) {
            System.err.println(
                    "Unable to restore file " + original + ": " + e.getMessage()
            );
        }
    }

    @Transactional
    public void deleteAudio(Long id) {
        synchronized (activeAnalyses) {
            if (activeAnalyses.containsKey(id) || !deletingRecordings.add(id)) {
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "Recording is in use"
                );
            }
        }

        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {
                    @Override
                    public int getOrder() {
                        return 1000;
                    }

                    @Override
                    public void afterCompletion(int status) {
                        endDeletion(id);
                    }
                }
            );
        }

        Audio audio = null;
        Path original = null;
        Path cleaned = null;
        Path backupDirectory = null;
        Path backupOriginal = null;
        Path backupCleaned = null;

        try {
            audio = getAudioById(id);

            if (audioAnalyzerRepository.existsByAudio_Id(id)) {
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "Cannot delete recording because analysis reports reference it"
                );
            }

            original = originalFile(id);

            cleaned = original.resolveSibling(
                    original.getFileName().toString()
                            .replaceFirst("\\.wav$", "_cleaned.wav")
            );

            backupDirectory = original.getParent()
                    .resolve(".delete-" + UUID.randomUUID());

            backupOriginal = backupDirectory.resolve(original.getFileName());
            backupCleaned = backupDirectory.resolve(cleaned.getFileName());

            Files.createDirectory(backupDirectory);

            Files.move(original, backupOriginal, StandardCopyOption.ATOMIC_MOVE);

            if (Files.exists(cleaned, LinkOption.NOFOLLOW_LINKS)) {
                if (!Files.isRegularFile(cleaned, LinkOption.NOFOLLOW_LINKS)) {
                    throw new IOException("Cleaned WAV is not a regular file");
                }

                Files.move(cleaned, backupCleaned, StandardCopyOption.ATOMIC_MOVE);
            }

            audioRepository.delete(audio);
            audioRepository.flush();

            final Path finalOriginal = original;
            final Path finalCleaned = cleaned;
            final Path finalBackupDirectory = backupDirectory;
            final Path finalBackupOriginal = backupOriginal;
            final Path finalBackupCleaned = backupCleaned;

            TransactionSynchronizationManager.registerSynchronization(
                    new TransactionSynchronization() {
                        @Override
                        public int getOrder() {
                            return 0;
                        }


                        @Override
                        public void afterCompletion(int status) {
                            if (status == STATUS_COMMITTED) {
                                try {
                                    Files.deleteIfExists(finalBackupOriginal);
                                    Files.deleteIfExists(finalBackupCleaned);
                                    Files.deleteIfExists(finalBackupDirectory);
                                } catch (IOException e) {
                                    System.err.println(
                                            "Unable to clean up audio backups: " + e.getMessage()
                                    );
                                }
                            } else {
                                restoreFile(finalBackupOriginal, finalOriginal);
                                restoreFile(finalBackupCleaned, finalCleaned);

                                try {
                                    Files.deleteIfExists(finalBackupDirectory);
                                } catch (IOException e) {
                                    System.err.println(
                                            "Unable to clean up rollback backup directory: "
                                                    + e.getMessage()
                                    );
                                }
                            }

                        }
                    }
            );

        } catch (Exception e) {

            if (backupOriginal != null && original != null) {
                restoreFile(backupOriginal, original);
            }

            if (backupCleaned != null && cleaned != null) {
                restoreFile(backupCleaned, cleaned);
            }

            if (backupDirectory != null) {
                try {
                    Files.deleteIfExists(backupDirectory);
                } catch (IOException cleanupError) {
                    e.addSuppressed(cleanupError);
                }
            }

            if (!TransactionSynchronizationManager.isSynchronizationActive()) {
                endDeletion(id);
            }

            if (e instanceof ResponseStatusException responseException) {
                throw responseException;
            }

            throw new ResponseStatusException(
                    HttpStatus.INTERNAL_SERVER_ERROR,
                    "Unable to delete recording safely",
                    e
            );
        }
    }

    private void endDeletion(Long id) {
        synchronized (activeAnalyses) {
            deletingRecordings.remove(id);
        }
    }

    private void deleteReservedAudio(Long id) {
        Audio audio = getAudioById(id);

        if (audioAnalyzerRepository.existsByAudio_Id(id)) {
            throw new ResponseStatusException(
                HttpStatus.CONFLICT,
                "Cannot delete recording because analysis reports reference it"
            );
        }

        Path original = originalFile(id);

        Path cleaned = original.resolveSibling(
            original.getFileName().toString().replaceFirst("\\.wav$", "_cleaned.wav")
        );

        Path backupDirectory = original.getParent().resolve(".delete-" + UUID.randomUUID());
        Path backupOriginal = backupDirectory.resolve(original.getFileName());
        Path backUpCleaned = backupDirectory.resolve(cleaned.getFileName());

        try {

            Files.createDirectory(backupDirectory);
            Files.move(original, backupOriginal, StandardCopyOption.ATOMIC_MOVE);

            if (Files.exists(cleaned, LinkOption.NOFOLLOW_LINKS)) {
                if (!Files.isRegularFile(cleaned, LinkOption.NOFOLLOW_LINKS)) {
                    throw new IOException("Cleaned WAV is not a regular file");
                }

                Files.move(cleaned, backUpCleaned, StandardCopyOption.ATOMIC_MOVE);
            }

            audioRepository.delete(audio);
            audioRepository.flush();

            TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {

                @Override
                public void afterCompletion(int status) {
                    if (status == STATUS_COMMITTED) {
                        try {
                            Files.deleteIfExists(backupOriginal);
                        } catch (IOException e) {
                            System.err.println("Unable to delete original WAV backup: " + e.getMessage());
                        }

                        try {
                            Files.deleteIfExists(backUpCleaned);
                        } catch (IOException e) {
                            System.err.println("Unable to delete cleaned WAV backup: " + e.getMessage());
                        }

                        try {
                            Files.deleteIfExists(backupDirectory);
                        } catch (IOException e) {
                            System.err.println("Unable to remove audio backup directory: " + e.getMessage());
                        }
                    } else {
                        try {
                            if (Files.exists(backupOriginal, LinkOption.NOFOLLOW_LINKS)) {
                                if (Files.exists(original, LinkOption.NOFOLLOW_LINKS)) {
                                    throw new IOException("Original WAV already exists during recovery");
                                }
                                Files.move(backupOriginal, original);
                            }
                        } catch (IOException restoreError) {
                            System.err.println("Unable to restore original WAV: " + restoreError.getMessage());
                        }

                        try {
                            if (Files.exists(backUpCleaned, LinkOption.NOFOLLOW_LINKS)) {
                                if (Files.exists(cleaned, LinkOption.NOFOLLOW_LINKS)) {
                                    throw new IOException("Cleaned WAV already exists during recovery");
                                }
                                Files.move(backUpCleaned, cleaned);
                            }
                        } catch (IOException restoreError) {
                            System.err.println("Unable to restore cleaned WAV: " + restoreError.getMessage());
                        }

                        try {
                            Files.deleteIfExists(backupDirectory);
                        } catch (IOException cleanupError) {
                            System.err.println("Unable to clean up rollback backup directory: " + cleanupError.getMessage());
                        }
                    }
                }
            }
        );

        } catch (Exception e) {
            try {
                if (Files.exists(backupOriginal, LinkOption.NOFOLLOW_LINKS)) {
                    if (Files.exists(original, LinkOption.NOFOLLOW_LINKS)) {
                        throw new IOException("Original WAV already exists during recovery");
                    }
                    Files.move(backupOriginal, original);
                }
            } catch (IOException restoreError) {
                e.addSuppressed(restoreError);
            }

            try {
                if (Files.exists(backUpCleaned, LinkOption.NOFOLLOW_LINKS)) {
                    if (Files.exists(cleaned, LinkOption.NOFOLLOW_LINKS)) {
                        throw new IOException("Cleaned WAV already exists during recovery");
                    }
                    Files.move(backUpCleaned, cleaned);
                }

            } catch (IOException restoreError) {
                e.addSuppressed(restoreError);
            }

            try {
                Files.deleteIfExists(backupDirectory);
            } catch (IOException cleanupError) {
                e.addSuppressed(cleanupError);
            }

            throw new ResponseStatusException(
                HttpStatus.INTERNAL_SERVER_ERROR,
                "Unable to delete recording safely",
                e
            );
        }
    }

}
