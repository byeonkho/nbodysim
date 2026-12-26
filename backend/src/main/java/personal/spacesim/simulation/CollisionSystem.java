package personal.spacesim.simulation;

import personal.spacesim.simulation.body.CelestialBodyWrapper;
import personal.spacesim.simulation.state.NBodyDerivatives;

import java.util.ArrayList;
import java.util.List;

/**
 * Perfectly inelastic contact between spheres. Keep a fixed slot per launch
 * body for integrators and streaming. A retired slot no longer participates in
 * gravity, and follows its survivor in the published samples.
 */
final class CollisionSystem {
    private final double[] mu;
    private final double[] radius;
    private final int[] owner;
    private final int massiveCount;
    private final List<Merger> pending = new ArrayList<>();
    private double stepLimit;

    CollisionSystem(List<CelestialBodyWrapper> bodies, int massiveCount) {
        this.massiveCount = massiveCount;
        mu = new double[bodies.size()];
        radius = new double[mu.length];
        owner = new int[mu.length];
        for (int i = 0; i < mu.length; i++) {
            mu[i] = i < massiveCount ? bodies.get(i).getMu() : 0;
            radius[i] = bodies.get(i).getRadius();
            owner[i] = i;
        }
    }

    int owner(int i) { return owner[i]; }
    double stepLimit() { return stepLimit; }

    // Close the gap in smaller steps before the point-mass force can become
    // singular. At contact the travel tolerance is 0.1% of the combined radii.
    // Test particles can be swept up but never attract or absorb other bodies.
    boolean resolve(double[] state, double maxStep, NBodyDerivatives gravity) {
        boolean changed = false;
        rescan: while (true) {
            stepLimit = maxStep;
            for (int a = 0; a < massiveCount; a++) {
                if (owner[a] != a) continue;
                for (int b = a + 1; b < owner.length; b++) {
                    if (owner[b] != b) continue;
                    double reach = radius[a] + radius[b];
                    if (reach <= 0) continue;
                    int i = 6 * a, j = 6 * b;
                    double dx = state[i] - state[j];
                    double dy = state[i + 1] - state[j + 1];
                    double dz = state[i + 2] - state[j + 2];
                    double d2 = dx * dx + dy * dy + dz * dz;
                    if (d2 <= reach * reach) {
                        int keep = mu[a] >= mu[b] ? a : b;
                        merge(state, keep, keep == a ? b : a, gravity);
                        changed = true;
                        // The new sphere may immediately touch another neighbor.
                        continue rescan;
                    }
                    double vx = state[i + 3] - state[j + 3];
                    double vy = state[i + 4] - state[j + 4];
                    double vz = state[i + 5] - state[j + 5];
                    double speed2 = vx * vx + vy * vy + vz * vz;
                    double distance = Math.sqrt(d2);
                    double travel = Math.max(0.001 * reach, 0.35 * (distance - reach));
                    double dt2 = stepLimit * stepLimit;
                    if (speed2 * dt2 > travel * travel) stepLimit = travel / Math.sqrt(speed2);
                    double gm = mu[a] + mu[b];
                    if (gm * dt2 > travel * d2) {
                        stepLimit = Math.min(stepLimit, Math.sqrt(travel * d2 / gm));
                    }
                }
            }
            return changed;
        }
    }

    private void merge(double[] state, int keep, int drop, NBodyDerivatives gravity) {
        double total = mu[keep] + mu[drop];
        double weight = total > 0 ? mu[drop] / total : 0;
        for (int c = 0; c < 6; c++) {
            int k = 6 * keep + c;
            state[k] += weight * (state[6 * drop + c] - state[k]);
        }
        double r = radius[keep], s = radius[drop];
        radius[keep] = Math.cbrt(r * r * r + s * s * s);
        mu[keep] = total;
        mu[drop] = 0;
        for (int i = 0; i < owner.length; i++) {
            if (owner[i] == drop) owner[i] = keep;
        }
        gravity.absorb(keep, drop);
        pending.add(new Merger(-1, keep, drop, total, radius[keep]));
    }

    // If a contact falls after the last saved sample of a transfer, retain it
    // until the first post-contact sample, even if that is in the next chunk.
    void publish(int sample, List<Merger> output) {
        for (int i = 0; i < pending.size(); i++) {
            Merger m = pending.get(i);
            output.add(new Merger(sample, m.survivor(), m.absorbed(), m.mu(), m.radius()));
        }
        if (!pending.isEmpty()) pending.clear();
    }
}
