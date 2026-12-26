package personal.spacesim.simulation;

import lombok.AccessLevel;
import lombok.Getter;
import org.hipparchus.geometry.euclidean.threed.Vector3D;
import personal.spacesim.simulation.body.CelestialBodyWrapper;

import java.util.ArrayList;
import java.util.List;

import static java.lang.Math.*;

/**
 * Fixed initial conditions, integrated and streamed like a solar run. Each
 * system uses its own length unit in AU, masses in Suns and normalized G=1.
 * Three-body seeds: https://www.aanda.org/articles/aa/pdf/2011/05/aa14949-10.pdf#page=21
 */
@Getter
public enum GravityScenario {
    FIGURE_EIGHT("figure-eight", 0.5, 3600,
        star("Star A", 1, 0.97000436, -0.24308753, 0.466203685, 0.43236573),
        star("Star B", 1, -0.97000436, 0.24308753, 0.466203685, 0.43236573),
        star("Star C", 1, 0, 0, -0.93240737, -0.86473146)),
    BINARY("binary-suns", 0.25, 3600,
        star("Star A", 0.6, -0.4, 0, 0, -0.4),
        star("Star B", 0.4, 0.6, 0, 0, 0.6),
        new Seed("Planet", 0.001, 71_492_000, 4, 0, 0, 0.5)),
    PYTHAGOREAN("three-body", 0.6, 3500,
        star("Star A", 3, 1, 3, 0, 0),
        star("Star B", 4, -2, -1, 0, 0),
        star("Star C", 5, 1, -1, 0, 0)),
    TROJANS("trojans", 0.2, 3600, trojans()),
    HOT_JUPITER("hot-jupiter", 0.045, 100, hotJupiter());

    private static final double AU = 149_597_870_700.0;
    private static final double SOLAR_GM = 1.32712440018e20;
    private final String id;
    private final double lengthAu;
    private final double maxStepSeconds;
    private final int massiveCount;
    private final List<String> names;
    @Getter(AccessLevel.NONE)
    private final List<Seed> seeds;

    private record Seed(String name, double mass, double radius, double x, double y, double vx, double vy) {}

    GravityScenario(String id, double lengthAu, double maxStepSeconds, Seed... seeds) {
        this.id = id;
        this.lengthAu = lengthAu;
        this.maxStepSeconds = maxStepSeconds;
        this.seeds = List.of(seeds);
        this.names = this.seeds.stream().map(Seed::name).toList();
        this.massiveCount = (int) this.seeds.stream().filter(b -> b.mass > 0).count();
        if (this.seeds.subList(0, massiveCount).stream().anyMatch(b -> b.mass == 0)) {
            throw new IllegalArgumentException("Tracers must follow all massive bodies");
        }
    }

    public static GravityScenario find(String id) {
        for (GravityScenario scenario : values()) {
            if (scenario.id.equals(id)) return scenario;
        }
        return null;
    }

    private static Seed star(String name, double mass, double x, double y, double vx, double vy) {
        return new Seed(name, mass, 695_700_000 * pow(mass, 0.8), x, y, vx, vy);
    }

    private static Seed[] trojans() {
        double giant = 0.005, omega = sqrt(1 + giant);
        // Start massless tracers 15 degrees beyond L4 and L5 so they librate.
        double x = cos(toRadians(75)), y = sin(toRadians(75));
        return new Seed[] {
            star("Star A", 1, 0, 0, 0, 0),
            new Seed("Giant", giant, 71_492_000, 1, 0, 0, omega),
            new Seed("Trojan A", 0, 60_000, x, y, -omega * y, omega * x),
            new Seed("Trojan B", 0, 60_000, x, -y, omega * y, omega * x)
        };
    }

    private static Seed[] hotJupiter() {
        double planet = 0.001, e = 0.22;
        double speed = sqrt((1 + planet) * (1 + e) / (1 - e));
        return new Seed[] {
            star("Star A", 1, 0, 0, 0, 0),
            new Seed("Hot Jupiter", planet, 71_492_000, 1 - e, 0, 0, speed)
        };
    }

    /** A fresh, barycentric set of SI states for each session. */
    public List<CelestialBodyWrapper> createBodies() {
        double mass = 0, x = 0, y = 0, vx = 0, vy = 0;
        for (Seed b : seeds) {
            mass += b.mass;
            x += b.mass * b.x;
            y += b.mass * b.y;
            vx += b.mass * b.vx;
            vy += b.mass * b.vy;
        }
        double length = lengthAu * AU;
        double speed = sqrt(SOLAR_GM / length);
        List<CelestialBodyWrapper> bodies = new ArrayList<>(seeds.size());
        for (Seed b : seeds) {
            var body = new CelestialBodyWrapper(b.name, b.mass * SOLAR_GM, b.radius,
                new Vector3D((b.x - x / mass) * length, (b.y - y / mass) * length, 0),
                new Vector3D((b.vx - vx / mass) * speed, (b.vy - vy / mass) * speed, 0));
            if ((this == HOT_JUPITER || this == TROJANS) && !bodies.isEmpty()) {
                body.setOrbitingBody("Star A");
            }
            bodies.add(body);
        }
        return bodies;
    }
}
