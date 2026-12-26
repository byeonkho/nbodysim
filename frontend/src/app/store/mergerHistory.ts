import type { Merger } from "./middleware/parseBinaryChunk";
import type { CelestialBodyProperties } from "./slices/SimulationSlice";

export interface MergerPhase {
  timeIndex: number;
  absorbed: string;
  survivor: string;
  bodies: CelestialBodyProperties[];
}

// Build a new roster only at contact. The position buffer keeps its original
// stride and names so rewinding never requires decoding a chunk again.
export function applyMerger(
  bodies: CelestialBodyProperties[],
  slots: string[],
  merger: Merger,
  start: number,
): MergerPhase {
  const find = (name: string) =>
    bodies.find((b) => b.name?.toUpperCase() === name.toUpperCase());
  const keep = find(slots[merger.survivor]);
  const drop = find(slots[merger.absorbed]);
  if (!keep?.name || !drop?.name || keep === drop)
    throw new Error("Unknown or retired merger body");
  const survivor = keep.name;
  const absorbed = drop.name;
  const { mu, radius } = merger;
  const next = bodies
    .filter((b) => b !== drop)
    .map((body) => {
      const oldParent = body.orbitingBody ? find(body.orbitingBody) : undefined;
      const parent = oldParent === drop ? keep : oldParent;
      if (body !== keep && parent !== keep) return body;
      const orbitingBody =
        parent === body ? undefined : (parent?.name ?? body.orbitingBody);
      const merged =
        body === keep
          ? {
              mu,
              radius,
              mass:
                keep.mass && keep.mu ? keep.mass * (mu / keep.mu) : undefined,
            }
          : {};
      const primary =
        orbitingBody === survivor
          ? mu
          : parent === body
            ? undefined
            : parent?.mu;
      return {
        ...body,
        ...merged,
        orbitingBody,
        orbitalMu: primary ? primary + (merged.mu ?? body.mu ?? 0) : 0,
      };
    });
  return { timeIndex: start + merger.sample, absorbed, survivor, bodies: next };
}
