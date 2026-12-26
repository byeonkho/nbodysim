import { Vector3 } from "three";
import {
  readBodyPositionInto,
  type ChunkBuffer,
} from "@/app/store/chunkBuffer";
import type { DisplayFrame } from "@/app/store/slices/SimulationSlice";
import { writePivotInto } from "./framePivot";

// SVG coordinates, with room outside the last ring for the focus marker.
export const MAP_RADIUS = 100;
export const MAP_SIZE = 232;

// The map looks down the scene's vertical axis. World X points right and
// world Z points down the screen, corresponding to the snapshot's X and Y.
// Compress the outer distances independently of the 3D camera's zoom/scale.
export function createMapProjection(buffer: ChunkBuffer) {
  const pivot = new Vector3();
  const points = buffer.bodyNames.map(() => new Vector3());

  function update(index: number, frame: DisplayFrame) {
    writePivotInto(pivot, buffer, index, frame);
    let extent = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      readBodyPositionInto(p, buffer, index, i);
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

// Leave the crowded inner area to the dots. Only the eight planets are
// candidates, so even a full catalog needs at most two short passes per planet.
export function mapLabelY(
  points: readonly Vector3[],
  index: number,
  active: number,
  labels: readonly number[],
): number | null {
  const { x, y } = points[index];
  if (Math.hypot(x, y) < 28) return null;
  const offset = index === active ? 22 : 16;
  const outward = y < 0 ? -offset : offset;
  for (const cy of [y + outward, y - outward]) {
    if (Math.abs(cy) > 104) continue;
    let clear = true;
    for (let i = 0; i < points.length; i++) {
      if (i === index) continue;
      const p = points[i];
      const d = i === active ? 15 : 7;
      if (
        (Math.abs(x - p.x) < 21 + d && Math.abs(cy - p.y) < 6 + d) ||
        (Math.abs(x - p.x) < 45 && Math.abs(cy - labels[i]) < 12)
      ) {
        clear = false;
        break;
      }
    }
    if (clear) return cy;
  }
  return null;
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
