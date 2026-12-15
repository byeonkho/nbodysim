import { PLANET_KEYS } from "./BodyCatalog";
import { BODY_DISPLAY } from "./BodyVisuals";
import { hasReference } from "./referenceBodies";

export type TourStepId =
  "welcome" | "timeline" | "body" | "frame" | "drift" | "setup";

export interface TourStep {
  id: TourStepId;
  target: string | null;
  placement: "above" | "below";
  eyebrow: string;
  copy: string;
}

// Replay uses the current simulation. Only inline planet buttons are reachable
// without first opening a group menu.
export function buildTour(
  bodies: readonly { name?: string }[],
  canCycle: boolean,
) {
  const names = new Set(bodies.map((b) => b.name?.trim().toUpperCase()));
  const key = names.has("EARTH")
    ? "EARTH"
    : PLANET_KEYS.find((k) => names.has(k) && hasReference(k));
  const planet = key ? BODY_DISPLAY[key] : null;
  const steps: TourStep[] = [
    {
      id: "welcome",
      target: null,
      placement: "below",
      eyebrow: "Welcome to nbodysim",
      copy: "Explore a ready-made solar system instantly. Then build your own and watch the simulator calculate how gravity shapes each orbit.",
    },
    {
      id: "timeline",
      target: "scrubber",
      placement: "above",
      eyebrow: "Travel through time",
      copy: "Drag along the timeline to change the date. If you see a numbered marker, select it to explore nearby events.",
    },
  ];
  if (planet) {
    steps.push({
      id: "body",
      target: `body-${key}`,
      placement: "below",
      eyebrow: `Follow ${planet}`,
      copy: names.has("SUN")
        ? `Select ${planet} to follow it with the camera. Look for the shape of its orbit in the panel on the right.`
        : `Select ${planet} to follow it with the camera. Include the Sun in Sim setup to see the shape of its orbit.`,
    });
  }
  if (canCycle) {
    steps.push({
      id: "frame",
      target: "frame-compass",
      placement: "below",
      eyebrow: "Change your point of view",
      copy: "Click Frame to switch between holding the Sun still and holding Earth still. The paths look different, but gravity stays the same.",
    });
  }
  if (planet) {
    steps.push({
      id: "drift",
      target: "drift",
      placement: "above",
      eyebrow: "Check the simulation",
      copy: `Turn on Drift to compare ${planet}’s position with NASA JPL’s reference position at the same moment. You can also continue without comparing.`,
    });
  }
  steps.push({
    id: "setup",
    target: "sim-setup",
    placement: "below",
    eyebrow: "Build your own solar system",
    copy: "Open Sim setup, choose bodies or change the start date, then press Run simulation. You can replay this tour from the question mark at the top.",
  });
  return { steps, planet };
}
