import { readFileSync } from "node:fs";
import { Vector3 } from "three";
import { expect, it } from "vitest";
import { decodeChunk } from "@/app/store/middleware/decodeChunk";
import {
  appendChunk,
  createChunkBuffer,
  readBodyPositionInto,
  readBodyStateInto,
} from "@/app/store/chunkBuffer";
import { computeOrbitalElements } from "./orbitalElements";
import {
  makeOrbitScratch,
  writeOsculatingEllipsePoints,
} from "./osculatingOrbit";
import { clipUrl, parsePresetClipBundle } from "./presetClipBundle";
import { createMapProjection, mapViewport } from "./systemMap";

async function loadClip(id: string) {
  const { manifest, chunks } = parsePresetClipBundle(
    new Uint8Array(readFileSync("public" + clipUrl(id))),
  );
  const { params } = manifest;
  const capacity = 1 + params.samplesPerChunk * params.chunkCount;
  const buffer = createChunkBuffer(
    manifest.celestialBodyPropertiesList.map((b) => b.name!),
    capacity,
  );
  for (const chunk of chunks) {
    const data = await decodeChunk(new Uint8Array(chunk).buffer);
    expect(data.bodyNames).toEqual(buffer.bodyNames);
    expect(
      appendChunk(
        buffer,
        data.positions,
        data.timestamps,
        data.deltaERelative,
        data.timestepCount,
        null,
        null,
        data.referenceEpochs,
      ),
    ).toBe(0);
  }
  expect(buffer.totalTimesteps).toBe(capacity);
  const epochs = buffer.referenceEpochs!;
  for (let i = 1; i < capacity; i++) {
    if (epochs[i] - epochs[i - 1] !== params.effectiveStepSeconds * 10 * 1000)
      throw new Error(`Unexpected snapshot gap at ${id} sample ${i}`);
  }
  return { buffer, manifest };
}

const rangesKm = {
  PHOBOS: ["MARS", 9100, 9700],
  DEIMOS: ["MARS", 23000, 24000],
  MIMAS: ["SATURN", 180000, 192000],
} as const;

it.each(["inner", "giants", "full"])(
  "%s keeps fast moons near their parents, including between saved frames",
  async (id) => {
    const { buffer } = await loadClip(id);
    const p = new Vector3();
    const q = new Vector3();
    for (const [moon, [parent, min, max]] of Object.entries(rangesKm)) {
      if (id === "inner" && moon === "MIMAS") continue;
      if (id === "giants" && moon !== "MIMAS") continue;
      const a = buffer.bodyNames.indexOf(moon);
      const b = buffer.bodyNames.indexOf(parent);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeGreaterThanOrEqual(0);
      for (let i = 0; i <= buffer.totalTimesteps - 1; i += 0.5) {
        readBodyPositionInto(p, buffer, i, a);
        readBodyPositionInto(q, buffer, i, b);
        const km = p.distanceTo(q) / 1000;
        if (!(km >= min && km <= max))
          throw new Error(`${moon} was ${km} km from ${parent} at ${i}`);
      }
    }
  },
);

it("Charon's readout and ellipse agree with its simulated revolutions", async () => {
  const { buffer, manifest } = await loadClip("full");
  const mu = manifest.celestialBodyPropertiesList.find(
    (b) => b.name === "CHARON",
  )!.orbitalMu!;
  const a = buffer.bodyNames.indexOf("CHARON");
  const b = buffer.bodyNames.indexOf("PLUTO");
  const p = new Vector3(),
    v = new Vector3();
  const q = new Vector3(),
    w = new Vector3();
  readBodyStateInto(p, v, buffer, 0, a);
  readBodyStateInto(q, w, buffer, 0, b);
  const elements = computeOrbitalElements(p, v, q, w, mu)!;
  expect(elements.eccentricity).toBeLessThan(0.002);
  const points = new Float32Array(96 * 3);
  expect(
    writeOsculatingEllipsePoints(
      points,
      96,
      p.sub(q),
      v.sub(w),
      mu,
      makeOrbitScratch(),
    ),
  ).toBe(true);
  for (let i = 0; i < points.length; i += 3) {
    const km = p.fromArray(points, i).length() / 1000;
    expect(km).toBeGreaterThan(19500);
    expect(km).toBeLessThan(19700);
  }

  // Count ascending crossings independently of the two-body formula.
  const crossings: number[] = [];
  let prev = 0;
  const times = buffer.referenceEpochs!;
  for (let i = 0; i < buffer.totalTimesteps; i++) {
    readBodyPositionInto(p, buffer, i, a);
    readBodyPositionInto(q, buffer, i, b);
    const z = p.z - q.z;
    if (prev < 0 && z >= 0)
      crossings.push(
        times[i - 1] - (prev / (z - prev)) * (times[i] - times[i - 1]),
      );
    prev = z;
  }
  expect(crossings.length).toBeGreaterThan(10);
  const periodDays =
    (crossings.at(-1)! - crossings[0]) / (crossings.length - 1) / 86400000;
  expect(periodDays).toBeCloseTo(6.38, 2);
  expect(elements.period / 86400).toBeCloseTo(periodDays, 2);
});

it("leaves space for fixed names across the entire default playback", async () => {
  const { buffer } = await loadClip("default");
  const projection = createMapProjection(buffer);
  for (const [width, height, frame] of [
    [220, 224, "helio"],
    [203, 111, "geo"],
  ] as const) {
    const { scale } = mapViewport(width, height);
    for (let t = 0; t < buffer.totalTimesteps; t++) {
      projection.update(t, frame);
      for (const p of projection.points) {
        if (!(
          Math.abs(p.x * scale) + 31 <= width / 2 &&
          Math.abs(p.y * scale) + 23 <= height / 2
        ))
          throw new Error(`Missing label clearance at ${frame} sample ${t}`);
      }
    }
  }
});
