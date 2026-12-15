import { describe, expect, it } from "vitest";
import { MOBILE_TOUR_STEPS } from "./mobileTourSteps";
import { buildTour, tourIndex } from "./tourSteps";

describe("tour welcome copy", () => {
  it("distinguishes instant presets from custom simulations", () => {
    const [welcome] = buildTour([], false).steps;

    expect(welcome?.copy).toContain("ready-made solar system");
    expect(welcome?.copy).toContain("build your own");
    expect(welcome?.copy).toContain("calculate");
    expect(welcome?.copy).not.toMatch(/computed live|pre-baked/i);
  });
});

describe("desktop tour targets", () => {
  it("prefers Earth over other visible planets and keeps setup last", () => {
    const tour = buildTour(
      [{ name: "Mercury" }, { name: "EARTH" }, { name: "Sun" }],
      true,
    );
    expect(tour.planet).toBe("Earth");
    expect(tour.steps.map((s) => s.target)).toEqual([
      null,
      "scrubber",
      "body-EARTH",
      "frame-compass",
      "drift",
      "sim-setup",
    ]);
  });

  it("can compare a visible planet without switching frames", () => {
    const tour = buildTour(
      [{ name: "SUN" }, { name: "jupiter" }, { name: "IO" }],
      false,
    );
    expect(tour.planet).toBe("Jupiter");
    expect(tour.steps.map((s) => s.id)).toEqual([
      "welcome",
      "timeline",
      "body",
      "drift",
      "setup",
    ]);
  });

  it("explains how to see a planet’s orbit when the Sun is absent", () => {
    const tour = buildTour([{ name: "Mars" }, { name: "Jupiter" }], false);
    expect(tour.steps.find((s) => s.id === "body")?.copy).toContain(
      "Include the Sun",
    );
  });

  it("advances past missing lessons without restarting", () => {
    const giants = buildTour(
      [{ name: "Jupiter" }, { name: "Sun" }],
      false,
    ).steps;
    expect(giants[tourIndex(giants, "frame")].id).toBe("drift");
    const empty = buildTour([{ name: "Sun" }], false).steps;
    expect(empty[tourIndex(empty, "body")].id).toBe("setup");
    expect(empty[tourIndex(empty, "drift")].id).toBe("setup");
  });

  it("omits inaccessible menus and unavailable comparisons", () => {
    const tour = buildTour(
      [{ name: "Sun" }, { name: "Moon" }, { name: "Pluto" }, {}],
      false,
    );
    expect(tour.planet).toBeNull();
    expect(tour.steps.map((s) => s.id)).toEqual([
      "welcome",
      "timeline",
      "setup",
    ]);
  });
});

describe("mobile tour welcome copy", () => {
  it("distinguishes instant presets from custom simulations", () => {
    const welcome = MOBILE_TOUR_STEPS.find((step) => step.id === "welcome");

    expect(welcome?.copy).toContain("ready-made solar system");
    expect(welcome?.copy).toContain("build your own");
    expect(welcome?.copy).toContain("calculate");
    expect(welcome?.copy).not.toMatch(/worked out live|pre-baked/i);
  });
});
