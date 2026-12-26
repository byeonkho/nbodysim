import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { BodyKey } from "@/app/constants/BodyVisuals";
import {
  GRAVITY_SCENARIOS,
  modelBody,
  SCENARIO_INTEGRATOR,
  SCENARIO_SAMPLES,
  SYSTEM_FRAME,
} from "@/app/constants/GravityScenarios";
import { INTEGRATOR_DEFAULT_BUCKETS } from "@/app/constants/PlaybackQuality";
import { DEFAULT_FRAME } from "@/app/constants/SimParams";
import { WIRE_FORMAT_VERSION } from "@/app/store/middleware/parseBinaryChunk";
import reducer, {
  cycleSimulationScale,
  setLastSimRequest,
} from "@/app/store/slices/SimulationSlice";
import { clipUrl, parsePresetClipBundle } from "./presetClipBundle";
import { matchPresetClip, type ClipMatchInput } from "./presetClipMatch";
import {
  PRESET_EPOCH,
  PRESET_INTEGRATOR,
  PRESET_TIME_UNIT,
} from "./runSimulation";
import { worldDistance } from "./scalePipeline";

const defaults = {
  epoch: PRESET_EPOCH,
  frame: SYSTEM_FRAME,
  integrator: SCENARIO_INTEGRATOR,
  timeStepUnit: PRESET_TIME_UNIT,
  fidelityBucket: INTEGRATOR_DEFAULT_BUCKETS[SCENARIO_INTEGRATOR],
};

describe.each(GRAVITY_SCENARIOS)("gravity preset $id", (scenario) => {
  it("loads a matching clip with every body in simulation order", () => {
    const { manifest, chunks } = parsePresetClipBundle(
      readFileSync("public" + clipUrl(scenario.id)),
    );
    expect(manifest.params).toMatchObject({
      ...defaults,
      formatVersion: WIRE_FORMAT_VERSION,
      dataRevision: 3,
      presetId: scenario.id,
      effectiveStepSeconds: scenario.maxStepSeconds,
      bodies: scenario.bodies,
      chunkCount: 1,
      samplesPerChunk: SCENARIO_SAMPLES,
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].length).toBeGreaterThan(0);
    expect(manifest.celestialBodyPropertiesList.map((b) => b.name)).toEqual(
      scenario.bodies,
    );
    for (const name of scenario.bodies) expect(modelBody(name)).toBeDefined();
  });

  it("routes any change to the physics or timeline to a live session", () => {
    const input: ClipMatchInput = {
      ...defaults,
      scenarioId: scenario.id,
      bodyKeys: new Set<BodyKey>(),
    };
    expect(matchPresetClip(input)).toBe(scenario.id);
    const changes: Partial<ClipMatchInput>[] = [
      { scenarioId: "unknown" },
      { mergeOnContact: true },
      { frame: DEFAULT_FRAME },
      { integrator: PRESET_INTEGRATOR },
      { epoch: "2024-06-06T00:00" },
      { timeStepUnit: "Seconds" },
      { fidelityBucket: "medHigh" },
    ];
    for (const change of changes)
      expect(matchPresetClip({ ...input, ...change })).toBeNull();
  });

  it("keeps distances linear across scale changes and restores the solar scale", () => {
    const base = {
      date: PRESET_EPOCH,
      frame: SYSTEM_FRAME,
      integrator: SCENARIO_INTEGRATOR,
      timeStepUnit: PRESET_TIME_UNIT,
    };
    let state = reducer(
      undefined,
      setLastSimRequest({
        ...base,
        scenarioId: scenario.id,
        celestialBodyNames: scenario.bodies,
      }),
    );
    const preset = state.simulationParameters.simulationScale.preset;
    expect(preset).toEqual({ modelExtentM: expect.any(Number) });
    expect(worldDistance(2e10, preset)).toBeCloseTo(
      2 * worldDistance(1e10, preset),
    );
    state = reducer(state, cycleSimulationScale());
    expect(state.simulationParameters.simulationScale.preset).toBe("realistic");
    state = reducer(state, cycleSimulationScale());
    expect(state.simulationParameters.simulationScale.preset).toEqual(preset);
    state = reducer(
      state,
      setLastSimRequest({
        ...base,
        frame: DEFAULT_FRAME,
        celestialBodyNames: ["Sun", "Earth"],
      }),
    );
    expect(state.simulationParameters.simulationScale.preset).toBe("log");
  });
});
