import { describe, expect, it } from "vitest";
import {
  NotableEventStreamScanner,
  type ScannerChunkPayload,
} from "./notableEventStreamScanner";

const DAY_MS = 86_400_000;

function radialChunk(
  radii: number[],
  startGlobal: number,
  names: [string, string] = ["Sun", "P"],
): ScannerChunkPayload {
  const positions = new Float64Array(radii.length * 2 * 6);
  const timestamps = new Float64Array(radii.length);
  for (let i = 0; i < radii.length; i++) {
    timestamps[i] = (startGlobal + i) * DAY_MS;
    positions[i * 12 + 6] = radii[i];
  }
  return {
    bodyNames: names,
    bodyCount: 2,
    timestepCount: radii.length,
    positions,
    timestamps,
  };
}

function pairChunk(
  separations: number[],
  startGlobal: number,
): ScannerChunkPayload {
  const positions = new Float64Array(separations.length * 2 * 6);
  const timestamps = new Float64Array(separations.length);
  for (let i = 0; i < separations.length; i++) {
    timestamps[i] = (startGlobal + i) * DAY_MS;
    positions[i * 12 + 6] = separations[i];
  }
  return {
    bodyNames: ["A", "B"],
    bodyCount: 2,
    timestepCount: separations.length,
    positions,
    timestamps,
  };
}

function refinedFlybyChunk(closest = 5.4): ScannerChunkPayload {
  const timestepCount = 12;
  const positions = new Float64Array(timestepCount * 2 * 6);
  const timestamps = new Float64Array(timestepCount);
  const dtSeconds = DAY_MS / 1000;
  for (let t = 0; t < timestepCount; t++) {
    timestamps[t] = t * DAY_MS;
    const base = t * 12 + 6;
    const x = t < 11 ? (t - closest) * 1e9 : 4e9;
    positions[base] = x;
    positions[base + 1] = 1e8;
    positions[base + 3] = t < 11 ? 1e9 / dtSeconds : -0.6e9 / dtSeconds;
  }
  return {
    bodyNames: ["A", "B"],
    bodyCount: 2,
    timestepCount,
    positions,
    timestamps,
  };
}

describe("NotableEventStreamScanner Sun-relative extrema", () => {
  it("detects a seam perihelion exactly once", () => {
    const scanner = new NotableEventStreamScanner();
    expect(scanner.consume(radialChunk([3, 2], 0), 0)).toEqual([]);

    const events = scanner.consume(radialChunk([1, 2, 3], 2), 2);

    expect(events.filter((event) => event.type === "perihelion")).toHaveLength(
      1,
    );
    expect(Math.round(events[0].timeIndex)).toBe(2);
    expect(scanner.consume(radialChunk([4, 5], 5), 5)).toEqual([]);
  });

  it("detects strict perihelion and aphelion but ignores flat extrema", () => {
    const scanner = new NotableEventStreamScanner();
    const events = scanner.consume(radialChunk([3, 1, 3, 5, 3, 3, 5], 0), 0);
    expect(
      events
        .filter((event) => event.type !== "closestApproach")
        .map((event) => event.type),
    ).toEqual(["perihelion", "aphelion"]);
  });

  it("reset clears the run schema", () => {
    const scanner = new NotableEventStreamScanner();
    scanner.consume(radialChunk([3, 2], 0), 0);
    scanner.reset();
    expect(() =>
      scanner.consume(radialChunk([1, 2, 3], 0, ["STAR", "Q"]), 0),
    ).not.toThrow();
  });

  it("fails closed on a schema change, then accepts the original schema fresh", () => {
    const scanner = new NotableEventStreamScanner();
    scanner.consume(radialChunk([3, 2], 0), 0);
    expect(() =>
      scanner.consume(radialChunk([1, 2], 2, ["P", "Sun"]), 2),
    ).toThrow(/body schema/i);
    expect(scanner.consume(radialChunk([3, 2, 1], 4), 4)).toEqual([]);
  });

  it("fails closed on an index gap and never creates an event across it", () => {
    const scanner = new NotableEventStreamScanner();
    scanner.consume(radialChunk([3, 2], 0), 0);
    expect(() => scanner.consume(radialChunk([1, 2], 5), 5)).toThrow(/index/i);
    expect(scanner.consume(radialChunk([3, 2, 1], 7), 7)).toEqual([]);
  });

  it("fails closed on malformed typed-array lengths", () => {
    const scanner = new NotableEventStreamScanner();
    const malformed = radialChunk([3, 2, 1], 0);
    malformed.positions = new Float64Array(1);
    expect(() => scanner.consume(malformed, 0)).toThrow(/malformed/i);
    expect(scanner.consume(radialChunk([3, 2, 1], 3), 3)).toEqual([]);
  });
});

describe("NotableEventStreamScanner closest-approach prominence", () => {
  it("retains the left peak across a normal chunk seam", () => {
    const scanner = new NotableEventStreamScanner();
    expect(
      scanner.consume(
        pairChunk([100, 90, 80, 70, 60, 50, 40, 30, 11, 10], 0),
        0,
      ),
    ).toEqual([]);

    const events = scanner.consume(pairChunk([11, 30, 60, 100, 90], 10), 10);

    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("closestApproach");
    expect(Math.round(events[0].timeIndex)).toBe(9);
    expect(events[0].severity).toBe("warn");
  });

  it("waits for the following peak to turn down", () => {
    const scanner = new NotableEventStreamScanner();
    expect(scanner.consume(pairChunk([100, 10, 20, 40], 0), 0)).toEqual([]);
    expect(scanner.consume(pairChunk([80], 4), 4)).toEqual([]);
    const events = scanner.consume(pairChunk([70], 5), 5);
    expect(events).toHaveLength(1);
    expect(Math.round(events[0].timeIndex)).toBe(1);
  });

  it("does not emit an unresolved final candidate", () => {
    const scanner = new NotableEventStreamScanner();
    expect(scanner.consume(pairChunk([100, 10, 20, 40, 80], 0), 0)).toEqual([]);
  });

  it("drops shallow and flat-bottom dips", () => {
    const shallow = new NotableEventStreamScanner();
    expect(shallow.consume(pairChunk([100, 98, 100, 99], 0), 0)).toEqual([]);
    const flat = new NotableEventStreamScanner();
    expect(flat.consume(pairChunk([100, 10, 10, 100, 90], 0), 0)).toEqual([]);
  });

  it("accepts a flat-topped surrounding peak after its later decline", () => {
    const scanner = new NotableEventStreamScanner();
    const events = scanner.consume(
      pairChunk([100, 10, 50, 100, 100, 90], 0),
      0,
    );
    expect(events).toHaveLength(1);
    expect(Math.round(events[0].timeIndex)).toBe(1);
  });

  it("prunes a pending event outside the live window", () => {
    const scanner = new NotableEventStreamScanner();
    scanner.consume(pairChunk([100, 10, 20], 0), 0);
    scanner.pruneBefore(2);
    expect(scanner.consume(pairChunk([100, 90], 3), 3)).toEqual([]);
  });

  it("refines the minimum between keyframes and emits it once", () => {
    const scanner = new NotableEventStreamScanner();
    const events = scanner.consume(refinedFlybyChunk(), 0);
    expect(events).toHaveLength(1);
    expect(events[0].timeIndex).toBeGreaterThan(4.8);
    expect(events[0].timeIndex).toBeLessThan(5.8);
    expect(events[0].magnitude).toBeLessThan(1.5e8);
    expect(scanner.consume(pairChunk([5e9, 4e9], 12), 12)).toEqual([]);
  });
});

it("skips solar oscillations of selected planets' moons but keeps the planet's extrema", () => {
  const scanner = new NotableEventStreamScanner();
  const chunk = radialChunk([4, 3, 4, 5, 4], 0, ["Sun", "Io"]);
  chunk.bodyNames.push("JUPITER");
  chunk.bodyCount = 3;
  chunk.positions = new Float64Array(5 * 18);
  for (let i = 0; i < 5; i++) {
    chunk.positions[i * 18 + 6] = [4, 3, 4, 5, 4][i];
    chunk.positions[i * 18 + 12] = [3, 2, 3, 4, 3][i];
  }
  const extrema = scanner
    .consume(chunk, 0)
    .filter((e) => e.type !== "closestApproach");
  expect(extrema.map((e) => e.bodies)).toEqual([["JUPITER"], ["JUPITER"]]);
});

it("spaces repeated sibling approaches across chunks and keeps a stronger warning", () => {
  const scanner = new NotableEventStreamScanner();
  const cycle = (i: number, minimum: number) =>
    scanner.consume(
      radialChunk([100, minimum, 100, 90, 100], i, ["IO", "Europa"]),
      i,
    );
  expect(cycle(0, 70)).toHaveLength(1);
  expect(cycle(5, 70)).toHaveLength(0);
  expect(cycle(10, 20)).toHaveLength(1);
  expect(cycle(15, 20)).toHaveLength(0);
  for (let i = 20; i < 40; i += 5) cycle(i, 20);
  expect(cycle(40, 20)).toHaveLength(1);
  scanner.pruneBefore(44);
  expect(cycle(45, 20)).toHaveLength(1);
});

it("uses the same UTC day as playback when the nearest sample is tomorrow", () => {
  for (const names of [
    ["A", "B"],
    ["Sun", "Mercury"],
  ]) {
    const chunk = refinedFlybyChunk(5.75);
    chunk.bodyNames = names;
    const events = new NotableEventStreamScanner().consume(chunk, 0);
    const flyby = events.find(
      (event) => event.timeIndex > 5.5 && event.timeIndex < 6,
    );
    expect(flyby?.message).toContain("1970-01-06");
  }
});

it("reports a solar minimum once even when the right peak arrives a chunk later", () => {
  const scanner = new NotableEventStreamScanner();
  const events = [
    ...scanner.consume(radialChunk([8, 4, 2, 4], 0), 0),
    ...scanner.consume(radialChunk([8, 4], 4), 4),
  ];
  expect(events.map((e) => e.type)).toEqual(["perihelion", "aphelion"]);
});

it("announces the merger and stops detecting approaches for the absorbed slot", () => {
  const scanner = new NotableEventStreamScanner();
  const events = scanner.consume({
    ...pairChunk([10, 4, 0, 0], 100),
    mergers: [{ sample: 2, survivor: 1, absorbed: 0, mu: 2, radius: 3 }],
  }, 100);
  expect(events).toEqual([expect.objectContaining({
    type: "merger", timeIndex: 102, message: "A merged into B"
  })]);
  expect(scanner.consume(pairChunk([10, 1, 10, 5], 104), 104)).toEqual([]);
});
