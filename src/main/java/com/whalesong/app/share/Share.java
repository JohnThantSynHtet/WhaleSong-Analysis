package com.whalesong.app.share;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

@Entity
@Getter
@Setter
public class Share {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private Long songId;
    private String owner;
    private String username;
    private String tags = "";

    public Share() {
    }

    public Share(Long songId, String owner, String username) {
        this.songId = songId;
        this.owner = owner;
        this.username = username;
    }
}
