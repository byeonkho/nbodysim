import type { Vector3Simple } from "@/app/store/slices/SimulationSlice";

export interface DriftMetrics {
  km: number; // straight-line separation predicted↔truth
  angleDeg: number | null; // no direction at the frame origin
}

/**
 * Physical drift between the integrator's predicted position and the true
 * position, both in metres in the same frame. No display pivot or scale is applied.
 */
export function driftMetrics(
  predicted: Vector3Simple,
  truth: Vector3Simple,
): DriftMetrics {
  const dx = predicted.x - truth.x;
  const dy = predicted.y - truth.y;
  const dz = predicted.z - truth.z;
  const km = Math.sqrt(dx * dx + dy * dy + dz * dz) / 1000;

  const pMag = Math.hypot(predicted.x, predicted.y, predicted.z);
  const tMag = Math.hypot(truth.x, truth.y, truth.z);
  let angleDeg: number | null = null;
  if (pMag > 0 && tMag > 0) {
    const dot =
      predicted.x * truth.x + predicted.y * truth.y + predicted.z * truth.z;
    // Clamp for floating-point safety before acos.
    const cos = Math.min(1, Math.max(-1, dot / (pMag * tMag)));
    angleDeg = (Math.acos(cos) * 180) / Math.PI;
  }
  return { km, angleDeg };
}
