/*
 * Copyright 2014-present the original author or authors.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package com.whalesong.app.config;

import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.security.autoconfigure.web.servlet.PathRequest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.WebSecurityCustomizer;
import org.springframework.security.config.annotation.web.configurers.AbstractAuthenticationFilterConfigurer;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;

/**
 * Spring Security configuration.
 *
 * @author Rob Winch
 * @author Vedran Pavic
 */
@Configuration
public class SecurityConfig {

	@Bean
	SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
		return http
            .authorizeHttpRequests(authorize -> authorize
                .requestMatchers("/api/csrf").permitAll()
                .requestMatchers("/h2-console", "/h2-console/**").denyAll()
                .requestMatchers("/api/**").authenticated()
                .anyRequest().permitAll())
            .exceptionHandling(errors -> errors
                .defaultAuthenticationEntryPointFor(
                    (request, response, exception) -> apiError(response, 401, "authentication_required", "Sign in to continue."),
                    request -> request.getRequestURI().substring(request.getContextPath().length()).startsWith("/api/"))
                .accessDeniedHandler((request, response, exception) -> {
                    if (request.getRequestURI().substring(request.getContextPath().length()).startsWith("/api/")) {
                        apiError(response, 403, "access_denied", "Request denied. Your session or security token may have expired.");
                    } else {
                        response.sendError(403);
                    }
                }))
            .requestCache(cache -> cache.requestCache(new org.springframework.security.web.savedrequest.NullRequestCache()))
            .formLogin(login -> login.loginPage("/login").defaultSuccessUrl("/", true).permitAll())
            .logout(logout -> logout.logoutSuccessHandler((request, response, authentication) -> response.setStatus(204)))
            .build();
	}

    private static void apiError(jakarta.servlet.http.HttpServletResponse response, int status,
            String code, String message) throws java.io.IOException {
        response.setStatus(status);
        response.setContentType("application/json");
        var json = tools.jackson.databind.json.JsonMapper.builder().build();
        var body = json.createObjectNode();
        body.put("schema_version", "1.0").put("status", "failed").put("complete", false);
        body.putObject("error").put("code", code).put("message", message);
        body.putNull("coverage");
        response.getWriter().write(json.writeValueAsString(body));
    }

	@Bean
	PasswordEncoder passwordEncoder() {
		return new BCryptPasswordEncoder();
	}
}