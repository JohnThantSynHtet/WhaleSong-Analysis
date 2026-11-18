package com.whalesong.app;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class FrontendResourcesTest {
    @Test
    void buildUsesCanonicalFrontendAndSchemas() throws Exception {
        for (String source : new String[]{"UI", "ml/schemas"}) {
            String target = source.equals("UI") ? "static" : "ml/schemas";
            try (var files = Files.walk(Path.of(source))) {
                for (Path file : files.filter(Files::isRegularFile).toList()) {
                    String relative = Path.of(source).relativize(file).toString().replace('\\', '/');
                    try (var resource = getClass().getResourceAsStream("/" + target + "/" + relative)) {
                        assertNotNull(resource, file.toString());
                        assertArrayEquals(Files.readAllBytes(file), resource.readAllBytes(), file.toString());
                    }
                }
            }
        }
        assertNull(getClass().getResource("/static/script.js"));
        assertNull(getClass().getResource("/application-ui.properties"));
        assertNull(getClass().getResource("/uploads"));
    }
}
