package com.whalesong.app.annotation;
import com.whalesong.app.audio.Audio;
import jakarta.persistence.*;

@Entity
@Table(name = "annotations")
public class Annotation {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(optional = false, fetch = FetchType.LAZY)
    @JoinColumn(name = "audio_id", nullable = false)
    private Audio audio;

    @Column(nullable = false)
    private double time;

    @Column(nullable = false, length = 10000)
    private String note;

    @Column(nullable = false, length = 4000)
    private String tags = "[]";

    public Long getId() {
	    return id;
    }

    public Audio getAudio() {
	    return audio;
    }

    public void setAudio(Audio audio) {
       this.audio = audio;
    }

    public double getTime() {
	    return time;
    }

    public void setTime(double time) {
	    this.time = time;
    }

    public String getNote() {
	    return note;
    }

    public void setNote(String note) {
	    this.note = note;
    }

    public String getTags() {
	    return tags;
    }

    public void setTags(String tags) {
	    this.tags = tags;
    }
}
