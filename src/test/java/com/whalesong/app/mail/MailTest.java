package com.whalesong.app.mail;

import com.whalesong.app.email.EmailService;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest
public class MailTest {
    @MockitoBean
    JavaMailSender mailSender;

    @Autowired
    EmailService emailService;

    @Test
    public void sendMail() {
        emailService.sendEmail("avale34@uic.edu", "Test Email", "Test!!");
    }

    @Test
    public void sendVerificationCode() {
        emailService.sendVerificationCodeEmail("avale34@uic.edu", "102423", 10);
    }
}
