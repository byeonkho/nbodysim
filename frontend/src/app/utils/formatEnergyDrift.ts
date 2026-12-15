// Magnitude of the system energy change as a percentage of its starting energy.
export function formatEnergyDrift(relativeEnergyResidual: number): string {
  if (!Number.isFinite(relativeEnergyResidual)) return "—";
  const magnitude = Math.abs(relativeEnergyResidual);
  if (magnitude === 0) return "0%";
  if (magnitude < 1e-6) return "<0.0001%";
  return `${(magnitude * 100).toFixed(4)}%`;
}
