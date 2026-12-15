// Mirrors the sessionless ground-truth provider. The remaining bodies have
// simulation inputs but no reference series for snapshot comparisons.
const referenceBodies = new Set([
  "MERCURY",
  "VENUS",
  "EARTH",
  "MARS",
  "JUPITER",
  "SATURN",
  "URANUS",
  "NEPTUNE",
  "PLUTO",
]);

export function hasReference(body: string): boolean {
  return referenceBodies.has(body.toUpperCase());
}
