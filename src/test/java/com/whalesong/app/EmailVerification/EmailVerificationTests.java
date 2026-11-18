package com.whalesong.app.EmailVerification;

import com.whalesong.app.email.EmailService;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import com.whalesong.app.user.User;
import com.whalesong.app.user.UserRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.doReturn;

@SpringBootTest
public class EmailVerificationTests {
    @MockitoBean
    JavaMailSender mailSender;

    @Autowired
    UserRepository userRepository;
    @Autowired
    EmailVerificationRepository emailVerificationRepository;

    @MockitoSpyBean
    @Autowired
    RandomTokenGenerator randomTokenGenerator;

    @Autowired
    EmailVerificationController emailVerificationController;

    @Autowired
    PasswordEncoder passwordEncoder;

    @Autowired
    private EmailService emailService;

    @BeforeEach
    void initializeDatabase() {
        String encodedPassword = passwordEncoder.encode("password");

        User user = new User();
        user.setEmail("avale34@uic.edu");
        user.setUsername("avale34");
        user.setPassword(encodedPassword);

        userRepository.save(user);
    }

    /**
     * Email verification
     *
     * @result User is verified after email verification is a success.
     */
    @Test
    @WithMockUser(username = "avale34")
    void simpleEmailVerificationTest() throws Exception {
        User user = userRepository.findByUsername("avale34").get();

        doReturn("123456").when(randomTokenGenerator).generateRandomToken();

        emailVerificationController.requestVerificationCode(user.getId());
        emailVerificationController.verifyEmail(user.getId(), "123456");

        user = userRepository.findByUsername("avale34").get();

        assertTrue(user.isVerified());
    }

    @AfterEach
    void clearRepository() {
        emailVerificationRepository.deleteAll();
        userRepository.deleteAll();
    }
}
