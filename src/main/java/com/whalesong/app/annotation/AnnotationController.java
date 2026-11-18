package com.whalesong.app.annotation;

import com.whalesong.app.audio.AudioService;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;

@RestController
@RequestMapping("/api/songs/{audioId}/annotations")
public class AnnotationController {
    private final AnnotationRepository annotationRepository;
    private final AudioService audioService;

    public AnnotationController(
            AnnotationRepository annotationRepository,
            AudioService audioService) {
        this.annotationRepository = annotationRepository;
        this.audioService = audioService;
    }

    public record AnnotationResponse(
        Long id,
        double time,
        String note,
        String tags) {}

    @GetMapping
    public List<AnnotationResponse> getAnnotations(@PathVariable Long audioId) {
        audioService.getAudioById(audioId);

        return annotationRepository
                .findByAudioIdOrderByTimeAsc(audioId)
                .stream()
                .map(annotation -> new AnnotationResponse(
                    annotation.getId(),
                    annotation.getTime(),
                    annotation.getNote(),
                    annotation.getTags()))
                .toList();
    }

    public record AnnotationRequest(
        double time,
        String note,
        String tags) {}

    @PostMapping
    public AnnotationResponse createAnnotation(
            @PathVariable Long audioId,
            @RequestBody AnnotationRequest request) {

        var audio = audioService.getAudioById(audioId);

        if (!Double.isFinite(request.time()) || request.time() < 0) {
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.BAD_REQUEST,
                "Annotation time must be a nonnegative finite number");
        }

        if (request.note() == null || request.note().length() > 10000
                || request.tags() == null || request.tags().length() > 4000) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.BAD_REQUEST,
                    "Invalid annotation text or tags");
        }

        Annotation annotation = new Annotation();
        annotation.setAudio(audio);
        annotation.setTime(request.time());
        annotation.setNote(request.note());
        annotation.setTags(request.tags());

        Annotation saved = annotationRepository.save(annotation);

        return new AnnotationResponse(
            saved.getId(),
            saved.getTime(),
            saved.getNote(),
            saved.getTags());
    }

    @PutMapping("/{annotationId}")
    public AnnotationResponse updateAnnotation(
            @PathVariable Long audioId,
            @PathVariable Long annotationId,
            @RequestBody AnnotationRequest request) {

        audioService.getAudioById(audioId);

        Annotation annotation = annotationRepository.findById(annotationId)
                .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.NOT_FOUND,
                    "Annotation not found"));

        if (!annotation.getAudio().getId().equals(audioId)) {
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.NOT_FOUND,
                "Annotation does not belong to this recording");
        }

        if (!Double.isFinite(request.time()) || request.time() < 0
                || request.note() == null || request.note().length() > 10000
                || request.tags() == null || request.tags().length() > 4000) {
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.BAD_REQUEST,
                "Invalid annotation data");
        }

        annotation.setTime(request.time());
        annotation.setNote(request.note());
        annotation.setTags(request.tags());

        Annotation saved = annotationRepository.save(annotation);

        return new AnnotationResponse(
            saved.getId(),
            saved.getTime(),
            saved.getNote(),
            saved.getTags());
    }

    @DeleteMapping("/{annotationId}")
    public ResponseEntity<Void> deleteAnnotation(
            @PathVariable Long audioId,
            @PathVariable Long annotationId) {

        audioService.getAudioById(audioId);

        Annotation annotation = annotationRepository.findById(annotationId)
                .orElseThrow(() -> new ResponseStatusException(
                    HttpStatus.NOT_FOUND,
                    "Annotation not found"));

        if (!annotation.getAudio().getId().equals(audioId)) {
            throw new ResponseStatusException(
                HttpStatus.NOT_FOUND,
                "Annotation does not belong to this recording");
        }

        annotationRepository.delete(annotation);

        return ResponseEntity.noContent().build();
    }
}