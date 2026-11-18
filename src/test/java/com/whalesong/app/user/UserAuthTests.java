package com.whalesong.app.user;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.ui.Model;
import org.springframework.ui.ModelMap;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;

import java.util.HashMap;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

@AutoConfigureMockMvc
@SpringBootTest
public class UserAuthTests {
    @Autowired
    UserController userController;

    @Autowired
    private UserRepository userRepository;

    @AfterEach
    public void clearRepository() {
        userRepository.deleteAll();
    }

    /**
     * Create a valid user
     * @result user will be created without any errors and persist (getUserById) will return the newly created user.
     */
    @Test
    public void createNewUser() {
        Model model = new ExtendedModelMap();
        MultiValueMap<String, String> paramMap = new LinkedMultiValueMap<>();

        paramMap.add("username", "username");
        paramMap.add("email", "username@gmail.com");
        paramMap.add("password", "super_secure_password1234!");
        paramMap.add("confirm_password", "super_secure_password1234!");

        String mvcName = userController.register(paramMap, model);

        assertEquals("register-success", mvcName);

        Optional<User> user = userRepository.findByUsername("username");

        assertTrue(user.isPresent());
        assertEquals("username", user.get().getUsername());
    }

    /**
     * Create an invalid user with duplicate username
     * @result 1st user is created without error but 2nd user (duplicate of 1st user) adds a usernameError attribute to model
     */
    @Test
    public void createDuplicateUsers() {
        Model model = new ExtendedModelMap();
        MultiValueMap<String, String> paramMap = new LinkedMultiValueMap<>();

        paramMap.add("username", "username");
        paramMap.add("email", "username@gmail.com");
        paramMap.add("password", "super_secure_password1234!");
        paramMap.add("confirm_password", "super_secure_password1234!");

        String mvcName = userController.register(paramMap, model);

        model = new ExtendedModelMap();

        assertEquals("register-success", mvcName);

        String mvcNameDupe = userController.register(paramMap, model);
        boolean usernameError = model.containsAttribute("usernameError");

        assertEquals("register", mvcNameDupe);
        assertTrue(usernameError);
    }

    /**
     * Create an invalid user with nonmatching passwords
     * @result user will be created without any errors and persist (getUserById) will return the newly created user.
     */
    @Test
    public void createUserShortPassword() {
        Model model = new ExtendedModelMap();
        MultiValueMap<String, String> paramMap = new LinkedMultiValueMap<>();

        paramMap.add("username", "username");
        paramMap.add("email", "username@gmail.com");
        paramMap.add("password", "bad");
        paramMap.add("confirm_password", "bad");

        String mvcName = userController.register(paramMap, model);
        boolean passwordError = model.containsAttribute("passwordError");

        assertEquals("register", mvcName);
        assertTrue(passwordError);
    }

    /**
     * Create an invalid user with nonmatching passwords
     * @result user will be created without any errors and persist (getUserById) will return the newly created user.
     */
    @Test
    public void createUserNonMatchingPassword() {
        Model model = new ExtendedModelMap();
        MultiValueMap<String, String> paramMap = new LinkedMultiValueMap<>();

        paramMap.add("username", "username");
        paramMap.add("email", "username@gmail.com");
        paramMap.add("password", "super_secure_password1234!");
        paramMap.add("confirm_password", "password not matching!!");

        String mvcName = userController.register(paramMap, model);
        boolean confirmPasswordError = model.containsAttribute("confirmPasswordError");

        assertEquals("register", mvcName);
        assertTrue(confirmPasswordError);
    }
}
