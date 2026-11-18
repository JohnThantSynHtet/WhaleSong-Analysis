package com.whalesong.app.user;

import lombok.Getter;
import lombok.Setter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

import java.util.Objects;
import java.util.Optional;

@Slf4j
@Controller
public class UserController {
    @Autowired
    UserRepository userRepository;
    @Autowired
    private PasswordEncoder passwordEncoder;

    @GetMapping("/register")
    String registerPage() {
        return "register";
    }

    @PostMapping(
        path = "/register",
        consumes = MediaType.APPLICATION_FORM_URLENCODED_VALUE
    )
    String register(@RequestParam MultiValueMap<String, String> paramMap, Model model) {
        String username = paramMap.getFirst("username");
        String email = paramMap.getFirst("email");
        String password = paramMap.getFirst("password");
        String confirmPassword = paramMap.getFirst("confirm_password");

        if (username == null || username.isBlank() || username.length() > 255 ||
                email == null || email.isBlank() || email.length() > 255 ||
                !email.matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+") ||
                password == null || confirmPassword == null) {
            model.addAttribute("registrationError", "Enter a username, valid email, and password confirmation.");
            return "register";
        }
        if (password.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72) {
            model.addAttribute("passwordError", "Password must be at most 72 UTF-8 bytes.");
            return "register";
        }

        boolean hasErrors = false;

        Optional<User> userOptional = userRepository.findByUsername(username);

        log.info(userOptional.toString());

        if (userOptional.isPresent()) {
            model.addAttribute("usernameError", "Username already exists.");
            hasErrors = true;
        }

        if (password.length() < 8) {
            model.addAttribute("passwordError", "Password must be at least 8 characters long.");
            hasErrors = true;
        }


        if (!Objects.equals(password, confirmPassword)) {
            model.addAttribute("confirmPasswordError", "Passwords do not match.");
            hasErrors = true;
        }

        if (hasErrors) {
            return "register";
        }

        User user = new User();
        String encodedPassword = passwordEncoder.encode(password);

        user.setUsername(username);
        user.setEmail(email);
        user.setPassword(encodedPassword);

        try {
            userRepository.saveAndFlush(user);
        } catch (org.springframework.dao.DataIntegrityViolationException exception) {
            model.addAttribute("usernameError", "Username already exists.");
            return "register";
        }

        return "register-success";
    }
}
