package com.whalesong.app.audio;

import com.whalesong.app.AudioCleaner.AudioCleaner;
import jakarta.servlet.http.HttpServletRequest;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.server.ResponseStatusException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Path;
import java.text.SimpleDateFormat;
import java.util.*;

@RestController
@RequestMapping("/api/songs")
public class AudioController {
    Logger logger = (Logger) LoggerFactory.getLogger(AudioController.class);

    @Autowired
    private AudioService audioService;
    @GetMapping
    public String Home() {
        return "Hello world!";
    }

    @Autowired
    private HttpServletRequest request;

    /**
     * Gets list of all audios found from all libraries
     * @return list of Audio objects
     */
    @GetMapping("/all")
    public List<Audio> getAllAudios() {
        return audioService.getAllAudios();
    }


    @GetMapping(value = "/file/{id}",
            produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    public Object getSongFile(@PathVariable Long id, @RequestParam(required = false, defaultValue = "0") Boolean clean // Get denoised file?
    ) {
        return new FileSystemResource(clean ? audioService.cleanedFile(id) : audioService.originalFile(id));
    }


    /**
     * Upload audio file to uploads folder
     * @param file
     * @return Audio object
     * @throws IOException
     */
    @PostMapping("/upload")
    public Audio uploadAudio(
        @AuthenticationPrincipal UserDetails currentUser,
        @RequestParam("file") MultipartFile file,
        @RequestParam(value = "name", required = false) String name
        ) throws IOException {
        String originalFilename = file.getOriginalFilename();
        assert originalFilename != null;

        // Calc a fingerprint of upload's contents
        byte[] fileBytes = file.getBytes();
        String sha256Hash;

        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(fileBytes);
            sha256Hash = HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalArgumentException("SHA-256 is unavailable", e);
        }

        // Reject dupes, rename inclusive
        if (audioService.audioHashAndUsernameExists(sha256Hash, currentUser.getUsername())) {
            throw new ResponseStatusException(
                HttpStatus.CONFLICT,
                "This audio file has already been uploaded"
            );
        }

        if (!originalFilename.endsWith(".wav")) {
            throw new Error("Unsupported file type.");
        }

        // Create audio object which will be stored in the db
        Audio audio = new Audio();
        audio.setSha256Hash(sha256Hash);
        audio.setUploadedBy(currentUser.getUsername());

        // Rename to id_cleaned.wav
        // This way we prevent overwritting files with the same name
        // Since every id is unique
        String realFilename = UUID.randomUUID() + ".wav";

        audio.setRealFilename(realFilename);
        audio.setOriginalFilename(originalFilename);
        audio.setName(
            name != null && !name.isBlank()
                ? name.trim()
                : originalFilename
        );

        Date today = new Date();
        SimpleDateFormat dateFormat = new SimpleDateFormat("yyyy/MM/dd");

        // Get directory of file
        String date = dateFormat.format(today);
        Path destinationPath = audioService.uploadDirectory(date);
        audio.setFilepath("/uploads/" + date + "/");

        Path destinationFile = destinationPath.resolve(realFilename);

        file.transferTo(destinationFile.toFile());

        logger.info(destinationFile.toString());

        return audioService.save(audio);
    }

    /**
     * Cleans audio by id
     * @param id
     * @return Audio object
     * @throws IOException
     * @throws InterruptedException
     */
    @PostMapping("/clean/{id}")
    public Audio cleanAudio(@PathVariable Long id) {
        Audio audio = audioService.getAudioById(id);

        if (audio == null) {
            throw new Error("No audio found");
        }

        if (audio.getIsCleaned()) {
            // Audio was already cleaned
            return audioService.save(audio);
        }

        logger.info(audio.toString());

        AudioCleaner audioCleaner = new AudioCleaner(audioService.originalFile(id), audioService.cleanedOutput(audio));

        if (!audioCleaner.clean()) {
            throw new Error("Could not clean file");
        }

        audio.setIsCleaned(true);

        return audioService.save(audio);
    }

    @PatchMapping("/{id}/rename")
    public Audio renameAudio(
        @PathVariable Long id,
        @RequestBody RenameAudioRequest request
    ) {
        return audioService.renameAudio(id, request.name());
    }

    public record RenameAudioRequest(String name) {}

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteAudio(@PathVariable Long id) {
        audioService.deleteAudio(id);
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/{id}/move")
    public Audio moveAudio(
            @PathVariable Long id,
            @RequestBody MoveAudioRequest request) {
        return audioService.moveAudio(id, request.libraryId());
    }

    public record MoveAudioRequest(Long libraryId) {}

}
