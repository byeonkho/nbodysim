package personal.spacesim.simulation;

import org.hipparchus.geometry.euclidean.threed.Vector3D;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.orekit.frames.FramesFactory;
import org.orekit.time.AbsoluteDate;
import personal.spacesim.simulation.body.CelestialBodyWrapper;
import personal.spacesim.simulation.state.GlobalState;
import personal.spacesim.simulation.state.NBodyDerivatives;
import personal.spacesim.utils.math.integrators.DP853Integrator;
import personal.spacesim.utils.math.integrators.EulerIntegrator;
import personal.spacesim.utils.math.integrators.Integrator;
import personal.spacesim.utils.math.integrators.RK4Integrator;
import personal.spacesim.utils.serializers.BinaryResponseSerializer;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class CollisionSystemTest {
    private static CelestialBodyWrapper body(String name, double mu, double x, double speed) {
        return new CelestialBodyWrapper(name, mu, 1, new Vector3D(x, 0, 0), new Vector3D(speed, 0, 0));
    }

    @Test
    void transfersMassMomentumVolumeAndGravityOnce() {
        var bodies = List.of(body("A", 2, 0, 5), body("B", 6, 2, 1), body("C", 4, 11.5, 0));
        var state = GlobalState.pack(bodies);
        var gravity = NBodyDerivatives.forBodies(bodies);
        var contacts = new CollisionSystem(bodies, 3);
        var events = new ArrayList<Merger>();
        assertTrue(contacts.resolve(state.data(), 1, gravity));
        assertFalse(contacts.resolve(state.data(), 1, gravity));
        contacts.publish(4, events);
        contacts.publish(5, events);
        assertEquals(List.of(new Merger(4, 1, 0, 8, Math.cbrt(2))), events);
        assertEquals(1.5, state.position(1).getX());
        assertEquals(2, state.velocity(1).getX());
        assertEquals(-0.08, gravity.derivatives(state).velocity(2).getX(), 1e-12);
        assertTrue(Double.isFinite(gravity.totalEnergy(state.data())));
    }

    @Test
    void simultaneousContactsCollapseToOneSurvivorAndNoGhostForces() {
        var bodies = List.of(body("A", 1, 1, 3), body("B", 2, 1, 0), body("C", 6, 1, -2));
        var state = GlobalState.pack(bodies);
        var gravity = NBodyDerivatives.forBodies(bodies);
        var contacts = new CollisionSystem(bodies, 3);
        assertTrue(contacts.resolve(state.data(), 1, gravity));
        assertEquals(2, contacts.owner(0));
        assertEquals(2, contacts.owner(1));
        assertEquals(-1, state.velocity(2).getX(), 1e-12);
        assertEquals(Vector3D.ZERO, gravity.derivatives(state).velocity(2));
        assertTrue(Double.isFinite(gravity.totalEnergy(state.data())));
    }

    @Test
    void testParticleDoesNotAddGravityOrImpulse() {
        var bodies = List.of(body("A", 1, 0, 5), body("T", 10, 1, -100));
        var state = GlobalState.pack(bodies);
        var contacts = new CollisionSystem(bodies, 1);
        contacts.resolve(state.data(), 1, NBodyDerivatives.forBodies(bodies, 1));
        var events = new ArrayList<Merger>();
        contacts.publish(0, events);
        assertEquals(1, events.getFirst().mu());
        assertEquals(5, state.velocity(0).getX());
    }

    @Test
    void shorteningTransfersPreservesBothContactTimesAcrossChunkBoundaries() {
        var sim = new Simulation("short", GravityScenario.PYTHAGOREAN.createBodies(),
                FramesFactory.getGCRF(), new DP853Integrator(), AbsoluteDate.J2000_EPOCH,
                "Hours", 20, 3000, 3, 3500);
        sim.enableMergers();
        sim.limitChunkSamples(100);
        var contacts = new ArrayList<Integer>();
        int offset = 0;
        for (int i = 0; i < 8; i++) {
            var chunk = sim.run();
            for (var merger : chunk.mergers()) contacts.add(offset + merger.sample());
            offset += chunk.snapshots().size();
        }
        assertEquals(List.of(376, 576), contacts);
    }

    @ParameterizedTest
    @MethodSource("integrators")
    void closeFlybyDoesNotCountAsContact(Integrator integrator) {
        var a = body("A", 1e-6, -50, 100);
        var b = body("B", 1e-6, 50, -100);
        b.setPosition(new Vector3D(50, 2.01, 0));
        var sim = new Simulation("miss", List.of(a, b), FramesFactory.getGCRF(), integrator,
                AbsoluteDate.J2000_EPOCH, "Seconds", 2, 5001);
        sim.limitChunkSamples(100);
        sim.enableMergers();
        assertTrue(sim.run().mergers().isEmpty());
    }

    static List<Integrator> integrators() {
        return List.of(new EulerIntegrator(), new RK4Integrator(), new DP853Integrator());
    }

    @ParameterizedTest
    @MethodSource("integrators")
    void fastCrossingBetweenSamplesMergesAndContinues(Integrator integrator) {
        var bodies = List.of(body("A", 1e-6, -50, 100), body("B", 1e-6, 50, -100));
        var sim = new Simulation("test", bodies, FramesFactory.getGCRF(), integrator,
                AbsoluteDate.J2000_EPOCH, "Seconds", 2, 5001);
        sim.limitChunkSamples(100);
        sim.enableMergers();
        var chunk = sim.run();
        assertEquals(100, chunk.snapshots().size());
        assertEquals(List.of(new Merger(1, 0, 1, 2e-6, Math.cbrt(2))), chunk.mergers());
        assertTrue(chunk.deltaERelative().values().stream().allMatch(Double::isFinite));
        var next = sim.run();
        assertTrue(next.mergers().isEmpty());
        assertEquals(0, next.snapshots().values().iterator().next().getFirst().position().getNorm(), 1e-7);
    }

    @Test
    void threeBodyPresetReportsTheFirstContactInTheBinaryStream() throws Exception {
        var dataRoot = getClass().getResource("/orekit-data-master");
        org.orekit.data.DataContext.getDefault().getDataProvidersManager()
                .addProvider(new org.orekit.data.DirectoryCrawler(java.nio.file.Path.of(dataRoot.toURI()).toFile()));
        var bodies = GravityScenario.PYTHAGOREAN.createBodies();
        var sim = new Simulation("test", bodies, FramesFactory.getGCRF(), new DP853Integrator(),
                AbsoluteDate.J2000_EPOCH, "Hours", 20, 3000, 3, 3500);
        sim.enableMergers();
        var result = sim.run();
        assertEquals(3000, result.snapshots().size());
        assertEquals(2, result.mergers().size(), result.mergers().toString());
        var merger = result.mergers().getFirst();
        assertEquals(376, merger.sample());
        assertEquals(2, merger.survivor());
        assertEquals(1, merger.absorbed());
        assertEquals(bodies.get(1).getMu() + bodies.get(2).getMu(), merger.mu());
        var data = new BinaryResponseSerializer().serialize(result, null);
        var wire = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        assertEquals(5, wire.get());
        wire.position(data.length - 50);
        assertEquals(2, wire.getShort(), result.mergers().toString());
        assertEquals(merger.sample(), wire.getInt());
        assertEquals(2, wire.getShort());
        assertEquals(1, wire.getShort());
        assertEquals(merger.mu(), wire.getDouble());
        assertEquals(merger.radius(), wire.getDouble());
        assertEquals(576, wire.getInt());
        assertEquals(2, wire.getShort());
        assertEquals(0, wire.getShort());
        assertEquals(merger.mu() + bodies.getFirst().getMu(), wire.getDouble());
        assertTrue(sim.run().mergers().isEmpty());
    }
}
