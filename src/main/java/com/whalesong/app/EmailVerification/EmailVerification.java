package com.whalesong.app.EmailVerification;

import com.whalesong.app.user.User;
import jakarta.persistence.*;
import lombok.Data;
import lombok.Getter;
import lombok.Setter;

import java.sql.Date;

@Data
@Entity
@Getter
@Setter
public class EmailVerification {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private String code;

    @ManyToOne
    @JoinColumn(name = "user_id")
    private User user;

    // Number of attempts for one request
    private int numberOfAttempts = 0;

    // Number of times user requests code
    private int numberOfRequests = 0;

    private Date issuedAt;
    private Date expiration;
}
