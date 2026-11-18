package com.whalesong.app.share;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface ShareRepository extends JpaRepository<Share, Long> {
    List<Share> findBySongId(Long songId);
    List<Share> findByUsername(String username);
    Share findBySongIdAndUsername(Long songId, String username);
    boolean existsBySongIdAndOwner(Long songId, String owner);
}
