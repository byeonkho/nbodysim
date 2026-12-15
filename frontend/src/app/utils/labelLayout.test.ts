import { describe, expect, it } from "vitest";
import { labelFits } from "./labelLayout";

const bounds = { left: 0, top: 40, right: 320, bottom: 350 };

describe("fixed label visibility", () => {
  it("checks the top edge as hover details grow upward", () => {
    expect(labelFits(160, 108, 56, 30, bounds, null)).toBe(true);
    expect(labelFits(160, 108, 56, 31, bounds, null)).toBe(false);
  });

  it("keeps the label inside the rail and dock even when the body leaves view", () => {
    expect(labelFits(31, 180, 56, 30, bounds, null)).toBe(false);
    expect(labelFits(289, 180, 56, 30, bounds, null)).toBe(false);
    expect(labelFits(160, 351, 56, 30, bounds, null)).toBe(false);
  });

  it("hides text behind the reticle or a control without moving it to another side", () => {
    const panel = { left: 120, right: 210, top: 140, bottom: 250 };
    expect(labelFits(160, 180, 56, 30, bounds, panel)).toBe(false);
    expect(labelFits(160, 180, 56, 30, bounds, null, panel)).toBe(false);
    expect(labelFits(160, 174, 56, 30, bounds, null, panel)).toBe(true);
  });
});
