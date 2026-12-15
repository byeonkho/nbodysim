import { describe, it, expect } from "vitest";
import { formatEnergyDrift } from "./formatEnergyDrift";

describe("formatEnergyDrift", () => {
  it("renders a small residual as a tiny percent drift", () => {
    expect(formatEnergyDrift(1e-6)).toBe("0.0001%");
  });
  it("distinguishes zero from values below display precision", () => {
    expect(formatEnergyDrift(0)).toBe("0%");
    expect(formatEnergyDrift(9e-7)).toBe("<0.0001%");
    expect(formatEnergyDrift(1e-12)).toBe("<0.0001%");
  });
  it("uses absolute value (sign-agnostic)", () => {
    expect(formatEnergyDrift(-1e-6)).toBe("0.0001%");
  });
  it("handles non-finite as a dash", () => {
    expect(formatEnergyDrift(NaN)).toBe("—");
  });
});
