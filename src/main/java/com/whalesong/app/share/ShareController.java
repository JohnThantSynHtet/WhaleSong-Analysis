package com.whalesong.app.share;

import com.whalesong.app.audio.Audio;
import com.whalesong.app.audio.AudioController;
import com.whalesong.app.audio.AudioRepository;
import com.whalesong.app.user.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class ShareController {
    @Autowired
    private AudioController audioController;
    @Autowired
    private AudioRepository audioRepository;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private ShareRepository shareRepository;

    @PostMapping(value = "/songs/upload", consumes = "multipart/form-data")
    public Audio upload(@AuthenticationPrincipal UserDetails currentUser, @RequestParam("file") MultipartFile file,
                        @RequestParam(value = "name", required = false) String name, HttpServletRequest request)
            throws IOException {
        String me = request.getRemoteUser();
        Audio audio = audioController.uploadAudio(currentUser, file, name);
        shareRepository.save(new Share(audio.getId(), me, me));
        return audio;
    }

    @GetMapping("/share/all")
    public List<Audio> all(HttpServletRequest request) {
        List<Long> ids = new ArrayList<>();
        for (Share share : shareRepository.findByUsername(request.getRemoteUser())) {
            ids.add(share.getSongId());
        }
        return audioRepository.findAllById(ids);
    }

    @GetMapping("/share/mine")
    public List<Map<String, Object>> mine(HttpServletRequest request) {
        String me = request.getRemoteUser();
        List<Map<String, Object>> list = new ArrayList<>();
        for (Share row : shareRepository.findByUsername(me)) {
            Long id = row.getSongId();
            if (row.getOwner().equals(me)) {
                if (audioRepository.existsById(id)) {
                    List<String> people = new ArrayList<>();
                    for (Share share : shareRepository.findBySongId(id)) {
                        if (!share.getUsername().equals(me)) {
                            people.add(share.getUsername());
                        }
                    }
                    String name = audioRepository.findById(id).get().getName();
                    list.add(Map.of("id", id, "name", name, "sharedWith", people));
                }
            }
        }
        return list;
    }

    @GetMapping("/share/with-me")
    public List<Map<String, Object>> withMe(HttpServletRequest request) {
        String me = request.getRemoteUser();
        List<Map<String, Object>> list = new ArrayList<>();
        for (Share share : shareRepository.findByUsername(me)) {
            Long id = share.getSongId();
            if (!share.getOwner().equals(me)) {
                if (audioRepository.existsById(id)) {
                    String name = audioRepository.findById(id).get().getName();
                    list.add(Map.of("id", id, "name", name, "owner", share.getOwner(), "tags", share.getTags()));
                }
            }
        }
        return list;
    }

    @PostMapping("/share/{songId}")
    public Map<String, Object> share(@PathVariable Long songId, @RequestParam String user,
            @RequestParam(defaultValue = "") String tags, HttpServletRequest request) {
        String me = request.getRemoteUser();
        if (!shareRepository.existsBySongIdAndOwner(songId, me)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        if (user.equals(me)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        if (user.isBlank() || userRepository.findByUsername(user).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        Share share = shareRepository.findBySongIdAndUsername(songId, user);
        if (share == null) {
            share = new Share(songId, me, user);
        }
        share.setTags(tags);
        shareRepository.save(share);
        return Map.of("id", songId, "sharedWith", user);
    }

    @DeleteMapping("/share/{songId}")
    public Map<String, Object> unshare(@PathVariable Long songId, @RequestParam String user,
            HttpServletRequest request) {
        String me = request.getRemoteUser();
        if (!shareRepository.existsBySongIdAndOwner(songId, me)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        Share share = shareRepository.findBySongIdAndUsername(songId, user);
        if (share != null) {
            if (!user.equals(me)) {
                shareRepository.delete(share);
            }
        }
        return Map.of("id", songId, "removed", user);
    }
}
