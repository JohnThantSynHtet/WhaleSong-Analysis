package com.whalesong.app.AudioCleaner;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.BufferedReader;
import java.io.File;
import java.nio.file.Path;
import java.nio.file.Files;
import java.io.InputStreamReader;

public class AudioCleaner {
    private static final Logger log = LoggerFactory.getLogger(AudioCleaner.class);
    private final Path original;
    private final Path cleaned;

    public AudioCleaner(Path original, Path cleaned) {
        this.original = original;
        this.cleaned = cleaned;
    }

    /**
     * Cleans audio file (denoise)
     * @return {boolean} success
     */
    public boolean clean() {
        try {
            File directory = new File("src/main/python").getAbsoluteFile();

            File executable = new File(
                    directory,
                    "dist/preprocessor/preprocessor"
            );

            System.out.println("Working directory: " + directory);
            System.out.println("Executable: " + executable.getAbsolutePath());
            System.out.println("Exists: " + executable.exists());

            ProcessBuilder processBuilder = new ProcessBuilder(
                    executable.getAbsolutePath(),
                    original.getParent().toString() + File.separator,
                    original.getFileName().toString()
            );

            processBuilder.directory(directory);
            processBuilder.redirectErrorStream(true);

            Process p = processBuilder.start();

            int exitCode = p.waitFor();

            System.out.println("Exit code: " + exitCode);

            // Logs python output
            BufferedReader bufferedReader = new BufferedReader(new InputStreamReader(p.getInputStream()));
            String line;
            while ((line = bufferedReader.readLine()) != null) {
                log.info(line);
            }

            // When an error occurs, there should be an error thrown
            BufferedReader bufferedErrorReader = new BufferedReader(new InputStreamReader(p.getErrorStream()));
            StringBuilder errorMessage = new StringBuilder();

            while ((line = bufferedErrorReader.readLine()) != null) {
                log.error(line);

                errorMessage.append(line).append("\n");
            }

            // Append python error
            // Sends to client
            // Maybe not the best idea
            if (!errorMessage.isEmpty()) {
                throw new Exception(errorMessage.toString());
            }
        } catch (Exception e) {
            log.error(e.toString());
        }

        return Files.isRegularFile(cleaned);

    }
}
