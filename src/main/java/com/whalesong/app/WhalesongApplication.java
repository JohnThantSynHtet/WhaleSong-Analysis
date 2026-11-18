package com.whalesong.app;

import com.whalesong.app.user.User;
import com.whalesong.app.user.UserRepository;
import jakarta.servlet.annotation.WebServlet;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.web.servlet.ServletRegistrationBean;
import org.springframework.context.annotation.Bean;

import java.io.*;
import java.util.Map;


@SpringBootApplication
public class WhalesongApplication {
    public static void main(String[] args) throws IOException, InterruptedException {
        // Please make sure you compile python files or some features may be broken.
        SpringApplication.run(WhalesongApplication.class, args);
    }
}