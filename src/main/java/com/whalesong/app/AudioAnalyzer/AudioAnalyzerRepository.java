package com.whalesong.app.AudioAnalyzer;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface AudioAnalyzerRepository extends JpaRepository<AudioAnalyzer, Long> {
    boolean existsByAudio_Id(Long audioId);
}
