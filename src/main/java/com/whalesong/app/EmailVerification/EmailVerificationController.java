package com.whalesong.app.EmailVerification;

import com.whalesong.app.email.EmailService;
import com.whalesong.app.user.CustomUserDetailsService;
import com.whalesong.app.user.User;
import com.whalesong.app.user.UserRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;

import java.sql.Date;
import java.util.Calendar;
import java.util.Objects;
import java.util.Optional;

@RequestMapping("/api/auth/email")
@RestController
public class EmailVerificationController {
    private final RandomTokenGenerator randomTokenGenerator;

    @Autowired
    CustomUserDetailsService customUserDetailsService;

    @Autowired
    UserRepository userRepository;

    @Autowired
    EmailVerificationRepository emailVerificationRepository;
    @Autowired
    private EmailService emailService;

    final int maxRequestsAllowed = 3;
    final int validAmountMinutes = 10;
    final int maxAttemptsAllowed = 4;

    public EmailVerificationController(RandomTokenGenerator randomTokenGenerator) {
        this.randomTokenGenerator = randomTokenGenerator;
    }

    @PostMapping("/requestCode/{userId}")
    String requestVerificationCode(@PathVariable Long userId) throws Exception {
        User user = userRepository.getReferenceById(userId);

        if (user.isVerified()) {
            throw new Exception("User is already verified!");
        }

        EmailVerification emailVerification = emailVerificationRepository.getByUser(user);

        if (emailVerification == null) {
            // Create a new one if not present already
            emailVerification = new EmailVerification();
            emailVerification.setNumberOfRequests(0);
            emailVerification.setNumberOfAttempts(0);
        }

        int numberOfRequests = emailVerification.getNumberOfRequests();

        if (numberOfRequests > maxRequestsAllowed) {
            throw new Exception("Number of requests exceeded");
        }

        emailVerification.setNumberOfAttempts(0);

        Date issuedAt = new Date(System.currentTimeMillis());
        Calendar calendar = Calendar.getInstance();
        calendar.setTime(issuedAt);
        calendar.add(Calendar.MINUTE, validAmountMinutes);

        Date expiration = new Date(calendar.getTimeInMillis());

        emailVerification.setIssuedAt(issuedAt);
        emailVerification.setExpiration(expiration);
        emailVerification.setUser(user);
        emailVerification.setCode(randomTokenGenerator.generateRandomToken());
        emailVerification.setNumberOfRequests(numberOfRequests+1);

        emailVerificationRepository.save(emailVerification);
        emailService.sendVerificationCodeEmail(user.getEmail(), emailVerification.getCode(), validAmountMinutes);

        return "Success!";
    }


    @PostMapping("/verify/{userId}/{code}")
    String verifyEmail(@PathVariable Long userId, @PathVariable String code) throws Exception {
        User user = userRepository.getReferenceById(userId);
        EmailVerification emailVerification = emailVerificationRepository.getByUser(user);

        if (emailVerification == null) {
            throw new Exception("Please request a code first");
        }

        int numberOfAttempts = emailVerification.getNumberOfAttempts();
        String correctCode = emailVerification.getCode();

        if (numberOfAttempts > maxAttemptsAllowed) {
            throw new Exception("Max attempts reached");
        }

        if (!Objects.equals(code, correctCode)) {
            emailVerification.setNumberOfAttempts(numberOfAttempts + 1);
            emailVerificationRepository.save(emailVerification);

            throw new Exception("Incorrect code");
        }

        // User is verified!! :D
        user.setVerified(true);

        userRepository.save(user);

        Authentication existingAuth = SecurityContextHolder.getContext().getAuthentication();

        assert existingAuth != null;

        UserDetails updatedPrincipal = customUserDetailsService.loadUserByUsername(user.getUsername());

        Authentication newAuth = new UsernamePasswordAuthenticationToken(
                updatedPrincipal,
                existingAuth.getCredentials(),
                updatedPrincipal.getAuthorities()
        );

        SecurityContextHolder.getContext().setAuthentication(newAuth);

        emailVerificationRepository.delete(emailVerification);

        return "Email verified!";
    }
}
