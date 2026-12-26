package personal.spacesim.apis;

import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.orekit.data.DataContext;
import org.orekit.data.DirectoryCrawler;
import org.orekit.time.AbsoluteDate;
import org.orekit.time.TimeScalesFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.junit.jupiter.SpringExtension;
import org.springframework.test.web.servlet.MockMvc;

import personal.spacesim.services.SimulationSessionService;
import personal.spacesim.services.SessionCapacityExceededException;
import personal.spacesim.services.GroundTruthProvider;
import personal.spacesim.apis.controller.SimulationController;
import personal.spacesim.simulation.GravityScenario;
import personal.spacesim.simulation.frame.CustomFrameFactory;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.regex.Pattern;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

@ExtendWith(SpringExtension.class)
@SpringBootTest
@AutoConfigureMockMvc
class SimulationControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private SimulationSessionService service;

    @BeforeAll
    static void loadOrekitData() {
        try {
            URL url = SimulationControllerTest.class.getClassLoader()
                    .getResource("orekit-data-master");
            if (url != null) {
                Path path = Paths.get(url.toURI());
                DataContext.getDefault().getDataProvidersManager()
                        .addProvider(new DirectoryCrawler(path.toFile()));
            }
        } catch (URISyntaxException e) {
            throw new UncheckedIOException(new IOException(e));
        }
    }

    private String liveSession() {
        return service.createSimulation(
                List.of("Sun"),
                "ICRF",
                "EULER",
                new AbsoluteDate("2024-01-01T00:00:00.000", TimeScalesFactory.getUTC()),
                "days",
                1,
                5000
        );
    }

    @Test
    void chunkComputeSaturationReturns503() throws Exception {
        SimulationSessionService saturated = mock(SimulationSessionService.class);
        when(saturated.getNextChunkBytes("busy", 0))
                .thenThrow(new SessionCapacityExceededException("busy"));
        var controller = new SimulationController(
                saturated,
                mock(GroundTruthProvider.class),
                mock(CustomFrameFactory.class));
        standaloneSetup(controller).build()
                .perform(post("/api/simulation/chunk")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sessionID\":\"busy\",\"expectedChunkIndex\":0}"))
                .andExpect(status().isServiceUnavailable());
    }

    @Test
    void chunkForUnknownSessionReturns410() throws Exception {
        mockMvc.perform(post("/api/simulation/chunk")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sessionID\":\"no-such-session\",\"expectedChunkIndex\":0}"))
                .andExpect(status().isGone());
    }

    @Test
    void chunkWithOutOfStepIndexReturns409() throws Exception {
        String sessionID = liveSession();
        mockMvc.perform(post("/api/simulation/chunk")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sessionID\":\"" + sessionID + "\",\"expectedChunkIndex\":5}"))
                .andExpect(status().isConflict());
    }

    @Test
    void chunkFirstRequestReturns200Octet() throws Exception {
        String sessionID = liveSession();
        mockMvc.perform(post("/api/simulation/chunk")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sessionID\":\"" + sessionID + "\",\"expectedChunkIndex\":0}"))
                .andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.APPLICATION_OCTET_STREAM))
                .andExpect(result -> {
                    byte[] body = result.getResponse().getContentAsByteArray();
                    if (body.length == 0) throw new AssertionError("expected chunk bytes");
                });
    }

    @ParameterizedTest
    @EnumSource(GravityScenario.class)
    void scenarioRunsThroughTheNormalSimulation(GravityScenario scenario) throws Exception {
        String request = """
                {"scenarioId":"%s","celestialBodyNames":["%s"],"date":"2024-06-05T00:00:00.000",
                 "frame":"icrf","integrator":"dp853","timeStepUnit":"Hours","fidelityBucket":"low"}
                """.formatted(scenario.getId(), String.join("\",\"", scenario.getNames()));
        var response = mockMvc.perform(post("/api/simulation/initialize")
                        .contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.celestialBodyPropertiesList.length()").value(scenario.getNames().size()))
                .andExpect(jsonPath("$.simulationMetaData.effectiveStepSeconds").value(scenario.getMaxStepSeconds()))
                .andReturn().getResponse();
        String id = JsonPath.read(response.getContentAsString(), "$.simulationMetaData.sessionID");
        try {
            var simulation = service.getSimulation(id);
            var chunk = simulation.run();
            assertEquals(3000, chunk.snapshots().size());
            assertTrue(chunk.deltaERelative().values().stream().allMatch(e -> Math.abs(e) < 1e-6));
            var initial = chunk.snapshots().entrySet().iterator().next();
            assertEquals(scenario.getNames(), initial.getValue().stream().map(b -> b.name()).toList());
            double closestA = Double.POSITIVE_INFINITY, closestB = Double.POSITIVE_INFINITY, farthest = 0;
            double unit = scenario.getLengthAu() * 149_597_870_700.0;
            for (var sample : chunk.snapshots().values()) {
                var a = sample.get(0).position();
                var b = sample.get(1).position();
                var c = sample.getLast().position();
                closestA = Math.min(closestA, a.distance(c) / unit);
                closestB = Math.min(closestB, b.distance(c) / unit);
                farthest = Math.max(farthest, a.distance(c) / unit);
                switch (scenario) {
                    case FIGURE_EIGHT -> {
                        assertEquals(0, a.add(b).add(c).getNorm() / unit, 1e-8);
                        assertTrue(c.getNorm() / unit < 1.1);
                    }
                    case BINARY -> {
                        assertEquals(1, a.distance(b) / unit, 0.002);
                        assertEquals(4, c.getNorm() / unit, 0.3);
                    }
                    case TROJANS -> {
                        var axis = b.subtract(a);
                        assertTrue(axis.crossProduct(sample.get(2).position().subtract(a)).getZ() > 0);
                        assertTrue(axis.crossProduct(c.subtract(a)).getZ() < 0);
                        assertEquals(1, a.distance(c) / unit, 0.1);
                    }
                    default -> { }
                }
            }
            if (scenario == GravityScenario.FIGURE_EIGHT) {
                // One full period in normalized units. Compare each star with its own
                // starting position at the closest available output time.
                double period = 6.325914 * Math.sqrt(Math.pow(unit, 3) / 1.32712440018e20);
                var closest = chunk.snapshots().entrySet().stream()
                        .min(java.util.Comparator.comparingDouble(entry ->
                                Math.abs(entry.getKey().durationFrom(initial.getKey()) - period)))
                        .orElseThrow();
                assertEquals(period, closest.getKey().durationFrom(initial.getKey()), 6_100);
                for (int i = 0; i < 3; i++) {
                    var start = initial.getValue().get(i).position();
                    assertTrue(start.distance(closest.getValue().get(i).position()) / unit < 0.006);
                }
            } else if (scenario == GravityScenario.PYTHAGOREAN) {
                assertTrue(closestA < 0.2 && closestB < 0.2);
            } else if (scenario == GravityScenario.HOT_JUPITER) {
                assertEquals(0.78, closestA, 1e-4);
                assertEquals(1.22, farthest, 1e-4);
            }
        } finally {
            service.removeSimulation(id);
        }
    }

    @Test
    void rejectsMismatchedScenarioRequestsBeforeReplacingTheSession() throws Exception {
        String prior = liveSession();
        try {
            String valid = """
                    {"scenarioId":"hot-jupiter","celestialBodyNames":["Star A","Hot Jupiter"],
                     "date":"2024-06-05","frame":"icrf","integrator":"rk4","timeStepUnit":"Hours",
                     "previousSessionID":"%s"}
                    """.formatted(prior);
            for (String request : List.of(valid.replace("hot-jupiter", "unknown"),
                    valid.replace("Star A", "Sun"), valid.replace("icrf", "heliocentric"),
                    valid.replace("\"scenarioId\":\"hot-jupiter\",", ""))) {
                mockMvc.perform(post("/api/simulation/initialize")
                                .contentType(MediaType.APPLICATION_JSON).content(request))
                        .andExpect(status().isBadRequest());
                assertNotNull(service.getSimulation(prior));
            }
        } finally {
            service.removeSimulation(prior);
        }
    }

    @Test
    void initializeResponseKeepsPublicJsonShape() throws Exception {
        String body = """
                {
                  "celestialBodyNames": ["Sun", "Earth"],
                  "date": "2024-01-01T00:00:00.000",
                  "frame": "ICRF",
                  "integrator": "EULER",
                  "timeStepUnit": "days",
                  "fidelityBucket": null
                }
                """;

        mockMvc.perform(post("/api/simulation/initialize")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.celestialBodyPropertiesList.length()").value(2))
                .andExpect(jsonPath("$.celestialBodyPropertiesList[0].name").value("SUN"))
                .andExpect(jsonPath("$.celestialBodyPropertiesList[0].mass").isNumber())
                .andExpect(jsonPath("$.celestialBodyPropertiesList[0].mu").isNumber())
                .andExpect(jsonPath("$.celestialBodyPropertiesList[0].radius").isNumber())
                .andExpect(jsonPath("$.celestialBodyPropertiesList[0].position").doesNotExist())
                .andExpect(jsonPath("$.celestialBodyPropertiesList[0].velocity").doesNotExist())
                .andExpect(jsonPath("$.celestialBodyPropertiesList[1].orbitalMu").isNumber())
                .andExpect(jsonPath("$.simulationMetaData.effectiveStepSeconds").value(86400.0))
                .andExpect(jsonPath("$.simulationMetaData.sessionID").isString());
    }

    @ParameterizedTest
    @ValueSource(strings = {"rk4", "dp853"})
    void limitedChunksPreserveTheEpochAndSampleSpacingAcrossSeams(String integrator) throws Exception {
        String body = """
                {"celestialBodyNames":["Sun","Earth"],"date":"2024-06-05T00:00:00.000",
                 "frame":"ICRF","integrator":"%s","timeStepUnit":"Hours",
                 "fidelityBucket":"medHigh","maxChunkSamples":3243}
                """.formatted(integrator);
        var response = mockMvc.perform(post("/api/simulation/initialize")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andReturn().getResponse();
        String id = JsonPath.read(response.getContentAsString(), "$.simulationMetaData.sessionID");
        try {
            var simulation = service.getSimulation(id);
            var epoch = new AbsoluteDate("2024-06-05T00:00:00.000", TimeScalesFactory.getUTC());
            double gap = integrator.equals("rk4") ? 7200.0 : 36_000_000.0 / 9999;
            int index = 0;
            for (int chunk = 0; chunk < 4; chunk++) {
                var samples = simulation.run().snapshots();
                assertTrue(samples.size() >= 3241 && samples.size() <= 3243);
                for (var date : samples.keySet()) {
                    assertEquals(index++ * gap, date.durationFrom(epoch), 1e-6);
                }
            }
        } finally {
            service.removeSimulation(id);
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {-1, 0, 1, 99, 10002})
    void invalidChunkLimitIsRejected(int limit) throws Exception {
        String body = initializeBody("2024-06-05T00:00:00.000", "")
                .replace("}", ",\"maxChunkSamples\":" + limit + "}");
        mockMvc.perform(post("/api/simulation/initialize")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest());
    }

    private static String initializeBody(String date, String prior) {
        return """
                {"celestialBodyNames":["Sun","Earth"],"date":"%s","frame":"ICRF",
                 "integrator":"EULER","timeStepUnit":"days","previousSessionID":"%s"}
                """.formatted(date, prior);
    }

    @ParameterizedTest
    @ValueSource(strings = {"2222-02-22T00:00:00Z", "1989-12-27T23:59:03.816Z", "2150-01-21T23:58:50.816Z"})
    void unsupportedStartTimePreservesPreviousSession(String date) throws Exception {
        String prior = liveSession();
        try {
            mockMvc.perform(post("/api/simulation/initialize")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(initializeBody(date, prior)))
                    .andExpect(status().isBadRequest())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.detail", org.hamcrest.Matchers.containsString("1989-12-27")))
                    .andExpect(jsonPath("$.detail", org.hamcrest.Matchers.containsString("2150-01-21")));

            mockMvc.perform(post("/api/simulation/chunk")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"sessionID\":\"" + prior + "\",\"expectedChunkIndex\":0}"))
                    .andExpect(status().isOk());
        } finally {
            service.removeSimulation(prior);
        }
    }

    @Test
    void initializeAcceptsBothMillisecondsAdvertisedInTheRangeError() throws Exception {
        var response = mockMvc.perform(post("/api/simulation/initialize")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(initializeBody("2222-02-22", "")))
                .andExpect(status().isBadRequest())
                .andReturn().getResponse();
        String detail = JsonPath.read(response.getContentAsString(), "$.detail");
        var bounds = Pattern.compile("between (\\S+) and (\\S+)\\.$").matcher(detail);
        assertTrue(bounds.find(), detail);
        assertEquals("1989-12-27T23:59:03.817Z", bounds.group(1));
        assertEquals("2150-01-21T23:58:50.815Z", bounds.group(2));
        for (String date : List.of(bounds.group(1), bounds.group(2))) {
            var accepted = mockMvc.perform(post("/api/simulation/initialize")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(initializeBody(date, "")))
                    .andExpect(status().isOk())
                    .andReturn().getResponse();
            String sessionID = JsonPath.read(
                    accepted.getContentAsString(), "$.simulationMetaData.sessionID");
            service.removeSimulation(sessionID);
        }
    }

    @Test
    void initializeWithPreviousSessionReleasesIt() throws Exception {
        String prior = liveSession();
        String body = "{"
                + "\"celestialBodyNames\":[\"Sun\",\"Earth\"],"
                + "\"date\":\"2024-01-01T00:00:00.000\","
                + "\"frame\":\"ICRF\","
                + "\"integrator\":\"EULER\","
                + "\"timeStepUnit\":\"days\","
                + "\"fidelityBucket\":null,"
                + "\"previousSessionID\":\"" + prior + "\"}";
        mockMvc.perform(post("/api/simulation/initialize")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk());

        // The prior session is now gone: a chunk request for it returns 410.
        mockMvc.perform(post("/api/simulation/chunk")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sessionID\":\"" + prior + "\",\"expectedChunkIndex\":0}"))
                .andExpect(status().isGone());
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "[\"Sun\",\"Earth\",\"earth\"]",
            "[\"Sun\",\"Ceres\",\"CERES\"]"
    })
    void initializeRejectsCaseInsensitiveDuplicateBodiesBeforeSideEffects(
            String bodyNamesJson
    ) throws Exception {
        String prior = liveSession();
        int sessionCountBefore = service.getAllSimulations().size();
        String body = "{"
                + "\"celestialBodyNames\":" + bodyNamesJson + ","
                + "\"date\":\"2024-01-01T00:00:00.000\","
                + "\"frame\":\"ICRF\","
                + "\"integrator\":\"EULER\","
                + "\"timeStepUnit\":\"days\","
                + "\"fidelityBucket\":null,"
                + "\"previousSessionID\":\"" + prior + "\"}";

        mockMvc.perform(post("/api/simulation/initialize")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isBadRequest())
                .andExpect(content().string(""));

        assertEquals(sessionCountBefore, service.getAllSimulations().size(),
                "duplicate rejection must not create a session");
        assertNotNull(service.getSimulation(prior),
                "duplicate rejection must not release the prior session");
    }
}
