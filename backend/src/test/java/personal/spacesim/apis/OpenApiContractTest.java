package personal.spacesim.apis;

import org.junit.jupiter.api.Test;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.responses.ApiResponse;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springdoc.core.utils.SpringDocAnnotationsUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Bean;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Pins the generated OpenAPI spec to the committed backend/openapi.json.
 *
 * <p>Assert mode (default): fails if the committed file differs from what
 * springdoc currently produces — i.e. a DTO/endpoint changed but the spec
 * wasn't regenerated. This is the backend half of the cross-language drift
 * gate (the frontend's api.ts is generated from this same file).
 *
 * <p>Write mode (-Dopenapi.write=true): overwrites backend/openapi.json and
 * passes. This is the regeneration command after an intentional API change.
 *
 * <p>The spec is normalized through a deterministic ObjectMapper (sorted keys,
 * indented) so the committed file is byte-stable across regenerations and the
 * git-diff gate doesn't false-positive. Generation uses MockMvc (no real port)
 * to avoid leaking a random host:port into the spec's `servers` block.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.MOCK)
@AutoConfigureMockMvc
class OpenApiContractTest {

    @TestConfiguration
    static class ErrorResponses {
        @Bean
        OpenApiCustomizer initializeValidationResponse() {
            return api -> {
                var problem = SpringDocAnnotationsUtils.extractSchema(
                        api.getComponents(), ProblemDetail.class, null, null, api.getSpecVersion());
                var response = new ApiResponse()
                        .description("Invalid simulation parameters. An out-of-range start time returns a problem "
                                + "with the supported UTC range. Other validation errors may have an empty body.")
                        .content(new Content().addMediaType(MediaType.APPLICATION_PROBLEM_JSON_VALUE,
                                new io.swagger.v3.oas.models.media.MediaType().schema(problem)));
                api.getPaths().get("/api/simulation/initialize").getPost().getResponses()
                        .addApiResponse("400", response);
            };
        }
    }

    // Resolved relative to the backend module dir (Maven sets user.dir to the
    // module root when running tests).
    private static final Path SPEC_FILE = Path.of("openapi.json");

    private static final JsonMapper CANONICAL = JsonMapper.builder()
            .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
            .enable(SerializationFeature.INDENT_OUTPUT)
            .build();

    @Autowired
    private MockMvc mockMvc;

    @Test
    void committedSpecMatchesGenerated() throws Exception {
        String raw = mockMvc.perform(get("/v3/api-docs"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();

        // Normalize: parse then re-serialize with sorted keys + indentation,
        // and strip the volatile `servers` block if present.
        JsonNode tree = CANONICAL.readTree(raw);
        if (tree.has("servers")) {
            ((ObjectNode) tree).remove("servers");
        }
        String canonical = CANONICAL.writeValueAsString(tree) + "\n";

        if (Boolean.getBoolean("openapi.write")) {
            Files.writeString(SPEC_FILE, canonical);
            return;
        }

        assertTrue(Files.exists(SPEC_FILE),
                "backend/openapi.json missing. Regenerate: "
                        + "./mvnw test -Dtest=OpenApiContractTest -Dopenapi.write=true");
        String committed = Files.readString(SPEC_FILE);
        assertEquals(committed, canonical,
                "OpenAPI spec drifted from the code. Regenerate the contract: "
                        + "(1) ./mvnw test -Dtest=OpenApiContractTest -Dopenapi.write=true "
                        + "(2) cd ../frontend && npm run gen:api, then commit both files.");
    }
}
