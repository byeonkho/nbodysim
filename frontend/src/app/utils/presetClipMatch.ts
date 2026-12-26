import {
  gravityScenario,
  SYSTEM_FRAME,
  SCENARIO_INTEGRATOR,
} from "@/app/constants/GravityScenarios";
import { CLIP_PRESETS, type ClipPreset } from "@/app/constants/ClipPresets";
import {
  PRESET_EPOCH,
  PRESET_INTEGRATOR,
  PRESET_TIME_UNIT,
} from "@/app/utils/runSimulation";
import { DEFAULT_FRAME, type TimeUnit } from "@/app/constants/SimParams";
import {
  INTEGRATOR_DEFAULT_BUCKETS,
  type FidelityBucket,
} from "@/app/constants/PlaybackQuality";
import type { BodyKey } from "@/app/constants/BodyVisuals";

export interface ClipMatchInput {
  scenarioId?: string;
  mergeOnContact?: boolean;
  bodyKeys: ReadonlySet<BodyKey>;
  epoch: string;
  frame: string;
  integrator: string;
  timeStepUnit: TimeUnit;
  fidelityBucket: FidelityBucket;
}

// A configuration that exactly reproduces a canonical preset scenario can play
// the precomputed clip instead of waking the backend. The match is exact: the
// shared fixed params plus a set-equal body selection (order-insensitive).
// Anything else returns null and runs live. A false positive would serve the
// wrong physics; a false negative just costs a live run, so every comparison
// errs strict.
export function matchPresetClip(
  input: ClipMatchInput,
): ClipPreset["id"] | null {
  if (input.mergeOnContact) return null;
  // datetime-local omits trailing zeros. Only accept picker precision and
  // interpret both values as UTC, independent of the browser's time zone.
  if (
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(
      input.epoch,
    ) ||
    Date.parse(input.epoch + "Z") !== Date.parse(PRESET_EPOCH + "Z")
  )
    return null;
  if (input.scenarioId) {
    const scenario = gravityScenario(input.scenarioId);
    return scenario &&
      input.frame === SYSTEM_FRAME &&
      input.integrator === SCENARIO_INTEGRATOR &&
      input.timeStepUnit === PRESET_TIME_UNIT &&
      input.fidelityBucket === INTEGRATOR_DEFAULT_BUCKETS[SCENARIO_INTEGRATOR]
      ? scenario.id
      : null;
  }
  if (input.frame !== DEFAULT_FRAME) return null;
  if (input.integrator !== PRESET_INTEGRATOR) return null;
  if (input.timeStepUnit !== PRESET_TIME_UNIT) return null;
  const defaultBucket =
    INTEGRATOR_DEFAULT_BUCKETS[PRESET_INTEGRATOR] ?? "medLow";
  if (input.fidelityBucket !== defaultBucket) return null;

  for (const preset of CLIP_PRESETS) {
    if (preset.keys.length !== input.bodyKeys.size) continue;
    if (preset.keys.every((k) => input.bodyKeys.has(k))) return preset.id;
  }
  return null;
}
