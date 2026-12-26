import { N_BY_BUCKET, INTEGRATOR_DEFAULT_BUCKETS } from "./PlaybackQuality";
import type { BodyKey } from "./BodyVisuals";

export const SYSTEM_FRAME = "System barycenter";
export const SCENARIO_INTEGRATOR = "dp853";
export const SCENARIO_SAMPLES =
  N_BY_BUCKET[INTEGRATOR_DEFAULT_BUCKETS[SCENARIO_INTEGRATOR]];

// Modeled bodies have no JPL identifiers. Reuse the texture library without
// giving these objects a solar catalog identity or a reference track.
interface ModelBody {
  color: string;
  texture: BodyKey;
  star?: boolean;
}

const visuals: Record<string, ModelBody> = {
  "STAR A": { color: "#ffb85e", texture: "SUN", star: true },
  "STAR B": { color: "#7cc6ff", texture: "SUN", star: true },
  "STAR C": { color: "#ff8699", texture: "SUN", star: true },
  PLANET: { color: "#6beada", texture: "NEPTUNE" },
  GIANT: { color: "#94afff", texture: "JUPITER" },
  "TROJAN A": { color: "#6beada", texture: "CERES" },
  "TROJAN B": { color: "#ff8699", texture: "VESTA" },
  "HOT JUPITER": { color: "#ff9490", texture: "JUPITER" },
};

export function modelBody(name: string): ModelBody | undefined {
  return visuals[name.toUpperCase()];
}

export interface GravityScenario {
  id: string;
  title: string;
  description: string;
  bodies: string[];
  extentAu: number;
  maxStepSeconds: number;
}

export const GRAVITY_SCENARIOS: GravityScenario[] = [
  {
    id: "figure-eight",
    title: "Figure eight",
    extentAu: 0.52,
    maxStepSeconds: 3600,
    description:
      "Three equal stars share a single path. Watch them take turns crossing the middle.",
    bodies: ["Star A", "Star B", "Star C"],
  },
  {
    id: "binary-suns",
    title: "Binary suns",
    extentAu: 1.04,
    maxStepSeconds: 3600,
    description:
      "Two stars circle each other about eight times while a planet goes around them both.",
    bodies: ["Star A", "Star B", "Planet"],
  },
  {
    id: "three-body",
    title: "Three-body chaos",
    extentAu: 2,
    maxStepSeconds: 3500,
    description:
      "Three stars start at rest. The heaviest, Star C, swings close to each of the lighter stars in turn.",
    bodies: ["Star A", "Star B", "Star C"],
  },
  {
    id: "trojans",
    title: "Trojan asteroids",
    extentAu: 0.22,
    maxStepSeconds: 3600,
    description:
      "Two asteroids share a giant planet’s orbit. Watch one stay ahead and the other behind as they drift around L4 and L5.",
    bodies: ["Star A", "Giant", "Trojan A", "Trojan B"],
  },
  {
    id: "hot-jupiter",
    title: "Hot Jupiter",
    extentAu: 0.056,
    maxStepSeconds: 100,
    description:
      "A gas giant races past its star and slows on the far side. A year here lasts less than four Earth days.",
    bodies: ["Star A", "Hot Jupiter"],
  },
];

export function gravityScenario(id?: string) {
  return GRAVITY_SCENARIOS.find((s) => s.id === id);
}
