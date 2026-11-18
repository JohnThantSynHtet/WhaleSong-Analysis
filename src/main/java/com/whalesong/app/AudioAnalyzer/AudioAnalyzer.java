package com.whalesong.app.AudioAnalyzer;

import com.whalesong.app.audio.Audio;
import jakarta.persistence.*;
import org.springframework.data.annotation.Reference;

@Entity
@Table(name="audio_analysis_reports")
public class AudioAnalyzer {
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Id
    private Long id;

    @ManyToOne
    @JoinColumn(name = "audio_id")
    @Reference
    private Audio audio;

    public Audio getAudio() {
        return audio;
    }

    public void setAudio(Audio audio) {
        this.audio = audio;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public Long getId() {
        return id;
    }

}
