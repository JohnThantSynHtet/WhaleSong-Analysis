package com.whalesong.app.user;

import org.jspecify.annotations.Nullable;
import org.springframework.security.core.GrantedAuthority;

public class AdminAuthority implements GrantedAuthority {
    @Override
    public @Nullable String getAuthority() {
        return "ADMIN";
    }
}
