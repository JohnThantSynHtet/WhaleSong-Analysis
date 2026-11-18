package com.whalesong.app.annotation;

import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface AnnotationRepository extends JpaRepository<Annotation, Long> {
    List<Annotation> findByAudioIdOrderByTimeAsc(Long audioId);

    void deleteByAudioId(Long audioId);
}