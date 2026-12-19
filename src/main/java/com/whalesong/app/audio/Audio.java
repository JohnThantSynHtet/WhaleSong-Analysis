package com.whalesong.app.audio;

import jakarta.persistence.*;
import com.whalesong.app.library.Library;
import lombok.Getter;
import lombok.Setter;
import org.jspecify.annotations.NonNull;
import org.springframework.data.annotation.CreatedDate;
import org.springframework.web.multipart.MultipartFile;

import java.text.SimpleDateFormat;
import java.util.Date;

@Getter
@Setter
@Entity
@Table(name="songs")
public class Audio {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private String name;
    private String filepath;

    @ManyToOne
    @JoinColumn(name = "library_id")
    private Library library;

    private String realFilename; // Name of file in server (because some files can have same name)
    private String originalFilename; // Name of file user had

    @Column(name = "sha256_hash", length = 64)
    private String sha256Hash;
    private Boolean isCleaned; // file was denoised or not
    private Date publishedOn;
    private Date updatedOn;

    private String uploadedBy;

    // As per suggestion by Singh: https://stackoverflow.com/a/67846756
    @PrePersist
    void onPrePersist() {
        // Set variables
        Date today = new Date();
        SimpleDateFormat dateFormat = new SimpleDateFormat("yyyy/MM/dd");

        publishedOn = today;
        updatedOn = today;
        isCleaned = false;

        // Keep the upload's directory if saving crosses midnight.
        if (filepath == null) filepath = "/uploads/" + dateFormat.format(today) + "/";
    }

    @PostPersist
    void onPostPersist() {
        Date today = new Date();
        SimpleDateFormat dateFormat = new SimpleDateFormat("yyyy/MM/dd");

        // Update date updated to today
        updatedOn = today;
    }
}
