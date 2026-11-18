package com.whalesong.app.audio;

import jakarta.persistence.*;
import com.whalesong.app.library.Library;
import org.jspecify.annotations.NonNull;
import org.springframework.data.annotation.CreatedDate;
import org.springframework.web.multipart.MultipartFile;

import java.text.SimpleDateFormat;
import java.util.Date;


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

    public Library getLibrary() {
        return library;
    }

    public void setLibrary(Library library) {
        this.library = library;
    }

    public String getRealFilename() {
        return realFilename;
    }

    public void setRealFilename(String realFilename) {
        this.realFilename = realFilename;
    }

    public String getOriginalFilename() {
        return originalFilename;
    }

    public void setOriginalFilename(String originalFilename) {
        this.originalFilename = originalFilename;
    }

    private String realFilename; // Name of file in server (because some files can have same name)
    private String originalFilename; // Name of file user had

    @Column(name = "sha256_hash", length = 64)
    private String sha256Hash;

    public String getSha256Hash() {
        return sha256Hash;
    }

    public void setSha256Hash(String sha256Hash) {
        this.sha256Hash = sha256Hash;
    }

    private Boolean isCleaned; // file was denoised or not
    private Date publishedOn;
    private Date updatedOn;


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

    public Long getId() {
        return id;
    }

    public Date getPublishedOn() {
        return publishedOn;
    }

    public void setPublishedOn(Date publishedOn) {
        this.publishedOn = publishedOn;
    }

    public Date getUpdatedOn() {
        return updatedOn;
    }

    public void setUpdatedOn(Date updatedOn) {
        this.updatedOn = updatedOn;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public Boolean getCleaned() {
        return isCleaned;
    }

    public void setCleaned(Boolean cleaned) {
        isCleaned = cleaned;
    }

    public String getFilepath() {
        return filepath;
    }

    public void setFilepath(String filepath) {
        this.filepath = filepath;
    }
}
