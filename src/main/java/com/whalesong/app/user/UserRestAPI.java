package com.whalesong.app.user;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Optional;

@RestController
public class UserRestAPI
{
    @Autowired
    UserRepository userRepository;

    @GetMapping("/api/auth/me")
    public UserDetails getDetails(@AuthenticationPrincipal UserDetails currentUser) {
        return currentUser;
    }

    @GetMapping("/api/csrf")
    public java.util.Map<String, String> csrf(org.springframework.security.web.csrf.CsrfToken token) {
        return java.util.Map.of("headerName", token.getHeaderName(), "token", token.getToken());
    }
}
