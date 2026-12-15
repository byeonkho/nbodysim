import type {
  CelestialBodyProperties,
  DisplayFrame,
} from "@/app/store/slices/SimulationSlice";
import { toTitleCase } from "./helpers";

// Range and speed follow the display frame. Orbital elements always need
// the physical parent, even if another reference is available for range.
export function bodyReadout(
  bodies: readonly CelestialBodyProperties[] | undefined,
  upperName: string,
  frame: DisplayFrame,
) {
  const find = (name: string) =>
    bodies?.find((p) => p.name?.trim().toUpperCase() === name);
  const activeProps = find(upperName);
  const parentName = activeProps?.orbitingBody?.trim().toUpperCase() ?? "";
  const orbitingNameUpper = parentName === upperName ? "" : parentName;
  const parent = orbitingNameUpper ? find(orbitingNameUpper) : undefined;
  // Older runs only carry the parent GM. Prefer the pair GM when available.
  const orbitalMu = parent ? (activeProps?.orbitalMu ?? parent.mu) : undefined;
  const reference =
    upperName === "MOON" || frame === "geo" ? "EARTH" : orbitingNameUpper;
  const stateVectorRefNameUpper =
    reference && reference !== upperName && find(reference) ? reference : "";
  const parentLabel =
    orbitingNameUpper === "SUN" ? "the Sun" : toTitleCase(orbitingNameUpper);
  const guidance =
    orbitingNameUpper && !parent
      ? `Include ${parentLabel} to see the orbit of ${toTitleCase(upperName)}.`
      : !stateVectorRefNameUpper && upperName === "EARTH" && frame === "geo"
        ? "Earth stays at the center of this view."
        : upperName === "SUN" && !stateVectorRefNameUpper
          ? "Select a planet to see its orbit around the Sun."
          : null;
  return {
    activeProps,
    orbitingNameUpper,
    parent,
    orbitalMu,
    stateVectorRefNameUpper,
    guidance,
  };
}
