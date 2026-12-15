import { describe, it, expect } from "vitest";
import { layoutMarkers } from "./markerLayout";
import type { SimEvent } from "@/app/store/slices/NotableEventsSlice";

function ev(id: number, timeIndex: number): SimEvent {
  return {
    id,
    type: "perihelion",
    timeIndex,
    bodies: ["P"],
    severity: "info",
    magnitude: 1,
    message: `e${id}`,
  };
}

describe("layoutMarkers", () => {
  it("places events by their local fraction of the track", () => {
    const out = layoutMarkers(
      [ev(1, 0), ev(2, 50), ev(3, 100)],
      0,
      101,
      1000,
      10,
    );
    expect(out.map((c) => Math.round(c.leftPct))).toEqual([0, 50, 100]);
    expect(out.every((c) => c.events.length === 1)).toBe(true);
  });

  it("drops evicted (local < 0) and future (local > 1) events", () => {
    const out = layoutMarkers(
      [ev(1, -5), ev(2, 50), ev(3, 200)],
      0,
      101,
      1000,
      10,
    );
    expect(out).toHaveLength(1);
    expect(out[0].events[0].id).toBe(2);
  });

  it("clusters markers closer than minGapPx", () => {
    // Track 1000px, minGap 10px -> 1% apart. Two events 0.5% apart cluster.
    const out = layoutMarkers([ev(1, 50), ev(2, 50.5)], 0, 101, 1000, 10);
    expect(out).toHaveLength(1);
    expect(out[0].events.map((e) => e.id).sort()).toEqual([1, 2]);
  });

  it("offsets local coordinates by bufferStart", () => {
    const out = layoutMarkers([ev(1, 1050)], 1000, 101, 1000, 10);
    expect(Math.round(out[0].leftPct)).toBe(50);
  });
});

it("keeps every fractional event reachable in non-overlapping touch targets", () => {
  const times = [0, 0.5, 22, 40, 71, 83, 99.5, 100];
  const groups = layoutMarkers(
    times.map((t, i) => ev(i, t)),
    0,
    101,
    240,
    44,
    44,
  );
  expect(groups.flatMap((g) => g.events.map((e) => e.timeIndex))).toEqual(
    times,
  );
  const centers = groups.map((g) => g.leftPct * 2.4);
  expect(centers[0]).toBeCloseTo(22);
  expect(centers.at(-1)).toBeLessThanOrEqual(218);
  for (let i = 1; i < centers.length; i++)
    expect(centers[i] - centers[i - 1]).toBeGreaterThanOrEqual(44);
  expect(layoutMarkers([ev(1, 1), ev(2, 99)], 0, 101, 32, 44, 44)).toHaveLength(
    1,
  );
});
