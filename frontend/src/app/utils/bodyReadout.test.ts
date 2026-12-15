import { describe, expect, it } from "vitest";
import { bodyReadout } from "./bodyReadout";

const sun = { name: "Sun", mu: 10 };
const earth = { name: "Earth", orbitingBody: "Sun", mu: 1 };
const mars = { name: "Mars", orbitingBody: "Sun", orbitalMu: 11 };

describe("body readout references", () => {
  it("keeps Earth-relative measurements when the orbital parent is absent", () => {
    expect(bodyReadout([earth, mars], "MARS", "geo")).toMatchObject({
      stateVectorRefNameUpper: "EARTH",
      orbitalMu: undefined,
      guidance: "Include the Sun to see the orbit of Mars.",
    });
  });

  it("omits self-relative measurements while keeping valid elements", () => {
    expect(bodyReadout([sun, earth], "EARTH", "geo")).toMatchObject({
      stateVectorRefNameUpper: "",
      orbitalMu: 10,
    });
  });

  it("uses the pair GM even when the state reference is Earth", () => {
    expect(bodyReadout([sun, earth, mars], "MARS", "geo")).toMatchObject({
      stateVectorRefNameUpper: "EARTH",
      orbitalMu: 11,
      guidance: null,
    });
  });
});
