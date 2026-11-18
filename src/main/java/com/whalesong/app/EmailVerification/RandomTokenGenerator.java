package com.whalesong.app.EmailVerification;

import org.springframework.stereotype.Component;

import java.util.Random;

@Component
public class RandomTokenGenerator {
    // Source - https://stackoverflow.com/a/51324081
    // Posted by Dev Sabby, modified by community. See post 'Timeline' for change history
    // Retrieved 2026-10-21, License - CC BY-SA 4.0
    public String generateRandomToken() {
        // It will generate 6 digit random Number.
        // from 0 to 999999
        Random rnd = new Random();
        int number = rnd.nextInt(999999);

        // this will convert any number sequence into 6 character.
        return String.format("%06d", number);
    }
}
