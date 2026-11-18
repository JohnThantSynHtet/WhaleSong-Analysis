package com.whalesong.app.audio;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/songs")
public class AudioAnalysisController {
    private final AudioService audio;
    private final MlClient ml;

    public AudioAnalysisController(AudioService audio, MlClient ml) {
        this.audio = audio;
        this.ml = ml;
    }

    @PostMapping("/analyze/{id}")
    public ResponseEntity<byte[]> analyze(@PathVariable Long id,
            @RequestParam(required = false) Integer channel,
            @RequestParam(required = false) String downmix) {
        if (id <= 0 || (channel != null && channel < 0)
                || (downmix != null && !downmix.equals("mean"))
                || (channel != null && downmix != null)) {
            return MlClient.error(422, "invalid_parameters", "Choose a valid recording and either channel or downmix=mean");
        }
        var file = audio.beginAnalysis(id);
        try {
            return ml.analyze(file, id, channel, downmix);
        } finally {
            audio.endAnalysis(id);
        }
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<byte[]> storageError(ResponseStatusException exc) {
        return MlClient.error(exc.getStatusCode().value(), "recording_unavailable", exc.getReason());
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    ResponseEntity<byte[]> invalidParameter() {
        return MlClient.error(422, "invalid_parameters", "Recording ID and channel must be integers");
    }
}
