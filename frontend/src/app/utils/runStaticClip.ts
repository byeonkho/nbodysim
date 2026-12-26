import {
  beginSimulationLaunch,
  finishSimulationLaunch,
} from "./simulationLaunch";
// Launch a precomputed preset clip from the static edge asset instead of the
// live backend. No /initialize, no /chunk, no session: the manifest is applied
// through the same loadSimulation reducer the live path uses, the bundled
// chunks are decoded through the same worker and appended to the buffer, and
// the null session means the prefetch middleware never fires. The clip is
// self-contained; reaching its end just freezes on the last frame
// (computeNextIndex clamps to totalTimesteps - 1). Returns false if the preset
// is unknown, the clip is too large for this client's buffer budget, or the
// asset is unreachable or corrupt, so the caller can fall back to a live run.
// "superseded" must never trigger fallback: a newer launch owns the scene.
import {
  gravityScenario,
  SCENARIO_SAMPLES,
} from "@/app/constants/GravityScenarios";
import type { AppDispatch } from "@/app/store/Store";
import { isCurrentLaunch, currentLaunchSignal } from "@/app/store/launchEpoch";
import {
  appendChunkToBuffer,
  loadSimulation,
  setIsPaused,
  setLastSimRequest,
} from "@/app/store/slices/SimulationSlice";
import { decodeSimulationChunk } from "@/app/store/middleware/simulationRequestThunk";
import {
  clipUrl,
  parsePresetClipBundle,
  type ParsedPresetClipBundle,
} from "@/app/utils/presetClipBundle";
import {
  CLIP_PRESETS,
  CLIP_SAMPLES_PER_CHUNK,
  type ClipPreset,
} from "@/app/constants/ClipPresets";
import { clipFitsClientBudget } from "@/app/store/chunkBuffer";

export async function runStaticClip(
  dispatch: AppDispatch,
  presetId: ClipPreset["id"],
): Promise<boolean | "superseded"> {
  // Unknown preset, or a clip too large for this client's buffer budget:
  // report "no clip" so every caller falls back to the live streaming path.
  const preset = CLIP_PRESETS.find((p) => p.id === presetId);
  const scenario = gravityScenario(presetId);
  const bodyCount = preset?.keys.length ?? scenario?.bodies.length;
  if (!bodyCount) return false;
  if (
    !clipFitsClientBudget(
      bodyCount,
      preset?.chunkCount ?? 1,
      scenario ? SCENARIO_SAMPLES : CLIP_SAMPLES_PER_CHUNK,
    )
  ) {
    return false;
  }

  // This launch's identity. Re-checked after every await below so a run that
  // starts mid-decode (live sim, or another clip) is not spliced into.
  const myEpoch = beginSimulationLaunch(dispatch);
  let loaded = false;

  try {
    let bytes: Uint8Array;
    try {
      const res = await fetch(clipUrl(presetId), {
        signal: currentLaunchSignal(),
      });
      if (!isCurrentLaunch(myEpoch)) return "superseded";
      if (!res.ok) return false;
      bytes = new Uint8Array(await res.arrayBuffer());
    } catch {
      return isCurrentLaunch(myEpoch) ? false : "superseded";
    }

    // A truncated or garbled asset throws here (bad JSON / out-of-range reads).
    // Nothing has been dispatched yet, so "no clip" is still a clean answer.
    let manifest: ParsedPresetClipBundle["manifest"];
    let chunks: ParsedPresetClipBundle["chunks"];
    try {
      ({ manifest, chunks } = parsePresetClipBundle(bytes));
      if (
        scenario &&
        (manifest.params.presetId !== scenario.id ||
          chunks.length !== 1 ||
          manifest.celestialBodyPropertiesList.length !==
            scenario.bodies.length ||
          scenario.bodies.some(
            (name, i) => manifest.celestialBodyPropertiesList[i].name !== name,
          ))
      )
        return false;
    } catch {
      return isCurrentLaunch(myEpoch) ? false : "superseded";
    }

    // A newer launch began while the asset was fetching/parsing: abandon this
    // clip rather than wiping the new run's state with loadSimulation.
    if (!isCurrentLaunch(myEpoch)) return "superseded";

    // simulationMetaData: null => no session => no chunk prefetch ever.
    dispatch(
      loadSimulation({
        celestialBodyPropertiesList: manifest.celestialBodyPropertiesList,
        simulationMetaData: null,
      }),
    );

    // Parity with the live launch path so status readouts have real values.
    dispatch(
      setLastSimRequest({
        ...(scenario && { scenarioId: scenario.id }),
        celestialBodyNames: manifest.params.bodies,
        date: manifest.params.epoch,
        frame: manifest.params.frame,
        integrator: manifest.params.integrator,
        timeStepUnit: manifest.params.timeStepUnit,
        effectiveStepSeconds: manifest.params.effectiveStepSeconds,
        fidelityBucket: manifest.params.fidelityBucket,
      }),
    );

    // Decode + append in order. Each chunk needs its own ArrayBuffer because the
    // worker transfers (neuters) the buffer it is handed; slice() copies into a
    // fresh, exactly-sized buffer.
    try {
      for (const chunk of chunks) {
        const payload = await decodeSimulationChunk(chunk.slice().buffer);
        // Superseded mid-decode: stop splicing clip chunks into a run that has
        // moved on. Mirrors the live chunk thunk's post-decode session check.
        if (!isCurrentLaunch(myEpoch)) return "superseded";
        dispatch(
          appendChunkToBuffer({
            bodyNames: payload.bodyNames,
            bodyCount: payload.bodyCount,
            timestepCount: payload.timestepCount,
            positions: payload.positions,
            timestamps: payload.timestamps,
            referenceEpochs: payload.referenceEpochs,
            mu: payload.mu,
            deltaERelative: payload.deltaERelative,
            dp853AvgStepSeconds: payload.dp853AvgStepSeconds,
            dp853AcceptRate: payload.dp853AcceptRate,
          }),
        );
      }
    } catch {
      // A mid-loop decode failure leaves earlier chunks in the buffer (still
      // paused, so nothing plays). Recovery relies on the caller's live
      // fallback: its loadSimulation dispatch rebuilds the buffer from scratch.
      return isCurrentLaunch(myEpoch) ? false : "superseded";
    }

    if (!isCurrentLaunch(myEpoch)) return "superseded";
    dispatch(setIsPaused(false));
    loaded = true;
    return true;
  } finally {
    finishSimulationLaunch(dispatch, myEpoch, !loaded);
  }
}
