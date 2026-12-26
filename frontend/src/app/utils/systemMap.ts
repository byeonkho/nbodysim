import { Vector3 } from "three";
import {
  readBodyPositionInto,
  type ChunkBuffer,
} from "@/app/store/chunkBuffer";
import type { DisplayFrame } from "@/app/store/slices/SimulationSlice";
import { writePivotInto } from "./framePivot";

export const MAP_RADIUS = 100;

// Leave a fixed gutter for an 11px name above a planet or below a moon.
// Keeping the entire ring inside it avoids shifting labels at the edges.
export function mapViewport(width: number, height: number) {
  const diameter = Math.max(1, Math.min(width - 64, height - 48));
  const scale = diameter / (2 * MAP_RADIUS);
  const w = width / scale;
  const h = height / scale;
  return {
    viewBox: `-${w / 2} -${h / 2} ${w} ${h}`,
    scale,
  };
}

// The map looks down the scene's vertical axis. World X points right and
// world Z points down the screen, corresponding to the snapshot's X and Y.
// Compress the outer distances independently of the 3D camera's zoom/scale.
export function createMapProjection(buffer: ChunkBuffer, names = buffer.bodyNames) {
  const pivot = new Vector3();
  const slots = names.map(name => buffer.bodyNames.indexOf(name));
  const points = names.map(() => new Vector3());

  function update(index: number, frame: DisplayFrame) {
    writePivotInto(pivot, buffer, index, frame);
    let extent = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      readBodyPositionInto(p, buffer, index, slots[i]);
      p.sub(pivot);
      extent = Math.max(extent, Math.hypot(p.x, p.y));
    }
    // Fit even a moon-only run. A single body at the origin stays centered.
    for (const p of points) {
      const radius = Math.hypot(p.x, p.y);
      if (!radius) continue;
      const fraction = Math.log1p(100 * (radius / extent)) / Math.log1p(100);
      p.multiplyScalar((fraction * MAP_RADIUS) / radius);
    }
  }
  return { points, update };
}

// A planet and its moons can occupy the same pixel. Freeze the choices at
// pointer time so playback can't move an item out from under a second tap.
export function nearbyBodies(
  points: readonly Vector3[],
  x: number,
  y: number,
  hitRadius: number,
) {
  return points
    .map((p, index) => ({ index, distance: Math.hypot(p.x - x, p.y - y) }))
    .filter((m) => m.distance <= hitRadius)
    .sort((a, b) => a.distance - b.distance)
    .map((m) => m.index);
}
