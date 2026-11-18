package com.whalesong.app.user;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
class AuthenticationSecurityTest {
    @Autowired MockMvc mvc;
    @Autowired UserRepository users;
    @Autowired PasswordEncoder encoder;

    @AfterEach
    void cleanup() { users.deleteAll(); }

    @Test
    void anonymousApisReturnJsonAndCsrfFailuresReturnForbidden() throws Exception {
        mvc.perform(get("/api/songs/all")).andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.error.code").value("authentication_required"));
        mvc.perform(post("/api/songs/analyze/1").with(csrf()))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/songs/analyze/1").with(user("test")))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("access_denied"));
        mvc.perform(post("/api/songs/analyze/1").with(user("test")).with(csrf().useInvalidToken()))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.complete").value(false));
        mvc.perform(get("/api/songs/all").with(user("test"))).andExpect(status().isOk());
        mvc.perform(get("/h2-console/").with(user("test"))).andExpect(status().isForbidden());
    }

    @Test
    void registrationLoginLogoutAndExpiredSession() throws Exception {
        mvc.perform(post("/register").with(csrf()).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .param("username", "member").param("email", "member@example.com")
                .param("password", "test-password").param("confirm_password", "test-password"))
                .andExpect(status().isOk()).andExpect(view().name("register-success"));
        String hash = users.findByUsername("member").orElseThrow().getPassword();
        assertNotEquals("test-password", hash);
        assertTrue(encoder.matches("test-password", hash));
        mvc.perform(post("/login").with(csrf()).param("username", "member").param("password", "wrong"))
                .andExpect(redirectedUrl("/login?error"));
        MockHttpSession session = (MockHttpSession) mvc.perform(post("/login").with(csrf())
                .param("username", "member").param("password", "test-password"))
                .andExpect(redirectedUrl("/" )).andReturn().getRequest().getSession(false);
        mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("member"))
                .andExpect(jsonPath("$.password").doesNotExist());
        mvc.perform(post("/logout").session(session)).andExpect(status().isForbidden());
        mvc.perform(post("/logout").session(session).with(csrf())).andExpect(status().isNoContent());
        assertTrue(session.isInvalid());
        mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized());
        MockHttpSession expired = (MockHttpSession) mvc.perform(post("/login").with(csrf())
                .param("username", "member").param("password", "test-password"))
                .andExpect(redirectedUrl("/")).andReturn().getRequest().getSession(false);
        expired.invalidate();
        mvc.perform(get("/api/auth/me").cookie(new jakarta.servlet.http.Cookie("JSESSIONID", expired.getId())))
                .andExpect(status().isUnauthorized());
        assertEquals(hash, users.findByUsername("member").orElseThrow().getPassword());
    }

    @Test
    void invalidRegistrationDoesNotCreateAccounts() throws Exception {
        for (String email : new String[]{"", "bad-email"}) {
            mvc.perform(post("/register").with(csrf()).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .param("username", "member").param("email", email)
                    .param("password", "test-password").param("confirm_password", "test-password"))
                    .andExpect(view().name("register")).andExpect(model().attributeExists("registrationError"));
        }
        mvc.perform(post("/register").with(csrf()).contentType(MediaType.APPLICATION_FORM_URLENCODED))
                .andExpect(view().name("register"));
        mvc.perform(post("/register").with(csrf()).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .param("username", "member").param("email", "member@example.com")
                .param("password", "x".repeat(73)).param("confirm_password", "x".repeat(73)))
                .andExpect(model().attributeExists("passwordError"));
        assertEquals(0, users.count());
    }

    @Test
    void concurrentDuplicateAtSaveReturnsRegistrationError() {
        UserController controller = new UserController();
        controller.userRepository = org.mockito.Mockito.mock(UserRepository.class);
        org.springframework.test.util.ReflectionTestUtils.setField(controller, "passwordEncoder", encoder);
        org.mockito.Mockito.when(controller.userRepository.saveAndFlush(org.mockito.ArgumentMatchers.any(User.class)))
                .thenThrow(new org.springframework.dao.DataIntegrityViolationException("Duplicate username"));
        var values = new org.springframework.util.LinkedMultiValueMap<String, String>();
        values.add("username", "member");
        values.add("email", "member@example.com");
        values.add("password", "test-password");
        values.add("confirm_password", "test-password");
        var model = new org.springframework.ui.ExtendedModelMap();
        assertEquals("register", controller.register(values, model));
        assertEquals("Username already exists.", model.get("usernameError"));
    }

    @Test
    void pagesRenderCsrfFieldsAndPublicTokenEndpointWorks() throws Exception {
        mvc.perform(get("/login")).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("name=\"_csrf\"")));
        mvc.perform(get("/register")).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("name=\"_csrf\"")));
        mvc.perform(get("/api/csrf")).andExpect(status().isOk())
                .andExpect(jsonPath("$.headerName").value("X-CSRF-TOKEN"))
                .andExpect(jsonPath("$.token").isNotEmpty());
    }
}
