import { describe, expect, it } from "vitest";
import { placeLabels } from "./labelLayout";

const bounds = { left: 0, top: 40, right: 320, bottom: 350 };
function box(x = 160, y = 180) {
  return {
    x,
    y,
    width: 56,
    height: 30,
    left: 0,
    top: 0,
    placement: -1,
    hovered: false,
  };
}

describe("screen label layout", () => {
  it("separates Earth and the Moon even when projected on the same pixel", () => {
    const pair = [box(), box()];
    placeLabels(pair, bounds, null);
    expect(pair.map((b) => b.placement)).toEqual([0, 1]);
    expect(pair[0].top + pair[0].height).toBeLessThan(pair[1].top);
  });
  it("keeps a hovered label visible and restores hidden neighbors after panning", () => {
    const dense = [box(), box(), box(), box(), box()];
    dense[4].hovered = true;
    placeLabels(dense, bounds, null);
    expect(dense[4].placement).toBe(0);
    expect(dense[3].placement).toBe(-1);
    dense[3].x = 36;
    placeLabels(dense, bounds, null);
    expect(dense[3].placement).toBe(0);
  });
  it("keeps a label in place as another body crosses its text", () => {
    const target = box();
    const crossing = box(80, 140);
    const labels = [target, crossing];
    for (const x of [80, 126, 160, 194, 240]) {
      crossing.x = x;
      placeLabels(labels, bounds, null);
      expect(target.placement).toBe(0);
      expect(crossing.placement).toBe(0);
    }
  });
  it("respects the rail, detail panel and reticle", () => {
    const labels = [box(32, 49), box(160, 341), box(36, 355), box()];
    placeLabels(labels, bounds, {
      left: 120,
      right: 180,
      top: 140,
      bottom: 250,
    });
    expect(labels.map((b) => b.placement).slice(0, 3)).toEqual([1, 0, -1]);
    expect(labels[3].placement).toBe(2);
  });
});
