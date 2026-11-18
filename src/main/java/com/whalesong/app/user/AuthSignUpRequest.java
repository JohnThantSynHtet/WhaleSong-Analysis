package com.whalesong.app.user;

import lombok.Data;

@Data
public class AuthSignUpRequest {
    String username;
    String email;
    String password;
}
