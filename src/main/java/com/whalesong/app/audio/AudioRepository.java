package com.whalesong.app.audio;

import java.util.ArrayList;
import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface AudioRepository extends JpaRepository<Audio, Long> {
    boolean existsBySha256Hash(String sha256Hash);

    List<Audio> findByLibraryId(Long libraryId);

    Audio findBySha256Hash(String sha256Hash);

    boolean existsAudioBySha256HashAndUploadedBy(String sha256Hash, String uploadedBy);
}
