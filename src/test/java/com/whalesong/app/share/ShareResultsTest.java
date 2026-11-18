package com.whalesong.app.share;

import com.jayway.jsonpath.JsonPath;
import com.whalesong.app.library.Library;
import com.whalesong.app.library.LibraryRepository;
import com.whalesong.app.user.User;
import com.whalesong.app.user.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;

import static org.hamcrest.Matchers.hasItem;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.forwardedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@AutoConfigureMockMvc
@SpringBootTest(properties = {
    "whalesong.audio.storage-root=target/share-test-storage",
    "spring.datasource.url=jdbc:h2:mem:sharetest;DB_CLOSE_DELAY=-1"
})
class ShareResultsTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private LibraryRepository libraryRepository;

    private Long testLibraryId;

    @BeforeEach
    void setUpUsers() {
        Library library = new Library();
        library.setName("Sharing Test Library");
        testLibraryId = libraryRepository.save(library).getId();

        for (String username : new String[]{"ana", "ben", "researcher"}) {
            if (userRepository.findByUsername(username).isEmpty()) {
                User user = new User();
                user.setUsername(username);
                user.setPassword("test-only-password");
                user.setRole("USER");
                user.setVerified(true);
                userRepository.save(user);
            }
        }
    }

    private String upload(int b) throws Exception {
        MockMultipartFile file = new MockMultipartFile("file", "song.wav", "audio/wav", new byte[]{(byte) b, 2, 3, 4});
        String json = mockMvc.perform(multipart("/api/songs/upload").file(file).with(user("ana")).with(csrf()))
                .andReturn().getResponse().getContentAsString();
        return JsonPath.read(json, "$.id").toString();
    }

    @Test
    void onlyOwnerShares() throws Exception {
        String id = upload(1);

        mockMvc.perform(post("/api/share/" + id).with(user("ben")).with(csrf()).param("user", "ben"))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/share/" + id).with(user("ana")).with(csrf()).param("user", "ana"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/share/" + id).with(user("ana")).with(csrf()).param("user", "researcher").param("tags", "humpback"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/songs/file/" + id).with(user("researcher")))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/share/with-me").with(user("researcher")))
                .andExpect(jsonPath("$[?(@.id == " + id + ")].tags").value(hasItem("humpback")));
        mockMvc.perform(delete("/api/share/" + id).with(user("ben")).with(csrf()).param("user", "researcher"))
                .andExpect(status().isForbidden());
        mockMvc.perform(delete("/api/share/" + id).with(user("ana")).with(csrf()).param("user", "researcher"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/songs/file/" + id).with(user("researcher")))
                .andExpect(status().isForbidden());
    }

    @Test
    void onlyOwnerDeletes() throws Exception {
        String id = upload(2);
        mockMvc.perform(post("/api/share/" + id).with(user("ana")).with(csrf()).param("user", "researcher"))
                .andExpect(status().isOk());

        mockMvc.perform(delete("/api/songs/" + id).with(user("ben")).with(csrf()))
                .andExpect(status().isForbidden());
        mockMvc.perform(delete("/api/songs/" + id).with(user("researcher")).with(csrf()))
                .andExpect(status().isForbidden());
        mockMvc.perform(patch("/api/songs/" + id + "/rename").with(user("researcher")).with(csrf()).contentType("application/json").content("{\"name\":\"x\"}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(put("/api/libraries/move-song/" + id).with(user("ben")).with(csrf()).contentType("application/json").content("{\"libraryId\":" + testLibraryId + "}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(delete("/api/library/remove-song/" + id).with(user("ben")).with(csrf()))
                .andExpect(status().isForbidden());
        mockMvc.perform(patch("/api/songs/" + id + "/rename").with(user("ana")).with(csrf()).contentType("application/json").content("{\"name\":\"x\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/libraries/move-song/" + id).with(user("ana")).with(csrf()).contentType("application/json").content("{\"libraryId\":" + testLibraryId + "}"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/library/all").with(user("ben")))
                .andExpect(status().isOk());
    }

    @Test
    void recipientCannotMove() throws Exception {
        String id = upload(4);
        mockMvc.perform(post("/api/share/" + id).with(user("ana")).with(csrf()).param("user", "researcher"))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/songs/" + id + "/move").with(user("researcher")).with(csrf()).contentType("application/json").content("{\"libraryId\":" + testLibraryId + "}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void noLeak() throws Exception {
        String id = upload(3);
        String mine = "$[?(@.id == " + id + ")]";

        mockMvc.perform(get("/api/songs/file/" + id).with(user("ana")))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/songs/file/" + id).with(user("ben")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/songs/file/" + id).with(user("ben")).with(request -> {
                    request.setRequestURI("/api/%73ongs/file/" + id);
                    return request;
                }))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/songs/file/" + id))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/songs/all").with(user("ben")))
                .andExpect(forwardedUrl("/api/share/all"));
        mockMvc.perform(get("/api/share/all").with(user("ben")))
                .andExpect(jsonPath(mine).doesNotExist());
        mockMvc.perform(get("/api/share/all").with(user("ana")))
                .andExpect(jsonPath(mine).exists());
        mockMvc.perform(get("/api/share/with-me").with(user("ana")))
                .andExpect(jsonPath(mine).doesNotExist());
    }
}
