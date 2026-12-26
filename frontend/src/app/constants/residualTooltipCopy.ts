// Tooltip copy for the integrator-residual UI. Shared between
// TopStatusStrip (ΔE/|E₀| cell) and BodyCard's system energy drift
// section header so the two surfaces don't drift. The DP853-specific
// strings render only on the body card (those rows hide when the
// active integrator is fixed-step).
//
// Tone follows the project's plain-English presentation-copy convention
// for a mixed-audience portfolio: no jargon names (DP853, RK4, Euler,
// dt, ΔE, etc.) in the body, no em-dashes.

export const RESIDUAL_CONCEPT_COPY =
  "This measures how much the system’s energy has changed since the start or the last merger. It counts bodies that pull on each other. Some small moons and asteroids are left out. Even a tiny change can hide a large position error. Turn on Drift to compare a planet’s position with reference data.";

export const AVG_STEP_COPY = `The smart integrator decides for itself how big each step should be. Big leaps when things are easy, small careful ones when planets get close. This is the average leap size for the most recent slice of the simulation. Smaller leaps mean the math is working harder right now.`;

export const ACCEPT_RATE_COPY = `After each step, the simulation double-checks its own work by doing the calculation two ways and comparing. If the two answers don't agree closely enough, it throws the step away and tries again with a smaller one. This is how often the first try passed the check. Usually near 100%. It drops when planets get close and the math gets tricky.`;
