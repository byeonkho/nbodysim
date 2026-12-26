import { describe, expect, it } from "vitest";
import { appendChunk, createChunkBuffer } from "@/app/store/chunkBuffer";
import {
  createMapProjection,
  MAP_RADIUS,
  mapViewport,
  nearbyBodies,
} from "./systemMap";

function system() {
  const buffer = createChunkBuffer(["SUN", "Earth", "Moon", "MARS"], 2);
  const row = (x: number, y = 0, z = 0) => [x, y, z, 0, 0, 0];
  appendChunk(
    buffer,
    new Float64Array([
      ...row(0),
      ...row(1),
      ...row(1.002),
      ...row(0, -30, 100),
      ...row(0),
      ...row(-1),
      ...row(-1.002),
      ...row(0, 30, 100),
    ]),
    new Float64Array([0, 1000]),
    new Float32Array(2),
    2,
  );
  return buffer;
}

describe("system map", () => {
  it("fits projected positions, preserves bearings and separates inner orbits", () => {
    const buffer = system();
    const { points, update } = createMapProjection(buffer);
    update(0, "helio");
    expect(points[0].x).toBe(0);
    expect(points[1].x).toBeGreaterThan(MAP_RADIUS / 4);
    expect(points[1].x).toBeLessThan(points[2].x);
    expect(points[3].y).toBeCloseTo(-MAP_RADIUS);
    update(1, "native");
    expect(points[1].x).toBeLessThan(0);
    expect(points[3].y).toBeCloseTo(MAP_RADIUS);
    update(0, "helio");
    expect(points[3].y).toBeCloseTo(-MAP_RADIUS);
    expect(buffer.positions[6]).toBe(1);
  });

  it("switches centers without a new buffer and keeps coincident points finite", () => {
    const { points, update } = createMapProjection(system());
    update(0, "geo");
    expect(points[1].x).toBe(0);
    expect(points[0].x).toBeLessThan(0);
    expect(points[2].x).toBeGreaterThan(0);
    update(0.5, "geo");
    for (const point of points) expect([point.x, point.y]).toEqual([0, 0]);
    update(1, "helio");
    expect(points[0].x).toBe(0);
    expect(points[1].x).toBeLessThan(0);
  });

  it.each([
    [220, 224],
    [203, 111],
    [354, 260],
  ])(
    "reserves fixed label space for every direction at %i by %i",
    (width, height) => {
      const { viewBox, scale } = mapViewport(width, height);
      const [left, top, w, h] = viewBox.split(" ").map(Number);
      expect(width / w).toBeCloseTo(scale);
      expect(height / h).toBeCloseTo(scale);
      expect((-left - MAP_RADIUS) * scale).toBeGreaterThan(31.9);
      expect((-top - MAP_RADIUS) * scale).toBeGreaterThan(23.9);
    },
  );

  it("offers every nearby body, nearest first, and handles empty space", () => {
    const { points, update } = createMapProjection(system());
    update(0, "helio");
    expect(nearbyBodies(points, points[2].x, 0, 12)).toEqual([2, 1]);
    expect(nearbyBodies(points, 0, -MAP_RADIUS, 12)).toEqual([3]);
    expect(nearbyBodies(points, 0, 50, 12)).toEqual([]);
  });
});
