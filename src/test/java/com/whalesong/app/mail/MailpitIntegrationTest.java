package com.whalesong.app.mail;

import com.whalesong.app.email.EmailService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Tag;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

@Tag("smtp-integration")
@SpringBootTest(properties = {
    "spring.mail.host=127.0.0.1",
    "spring.mail.port=1025",
    "spring.mail.properties.mail.smtp.auth=false",
    "spring.mail.properties.mail.smtp.starttls.enable=false"
})
class MailpitIntegrationTest {

    @Autowired
    private EmailService emailService;

    @Test
    void sendsRealEmailThroughMailpit() {
        emailService.sendEmail(
            "test@example.com",
            "Whalesong Java Integration Test",
            "This email was sent by Whalesong's EmailService."
        );
    }
}
