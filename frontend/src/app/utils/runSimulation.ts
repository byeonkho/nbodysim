import { currentLaunchEpoch, isCurrentLaunch } from "@/app/store/launchEpoch";
import type { AppDispatch } from "@/app/store/Store";
import { store } from "@/app/store/Store";
import { initializeCelestialBodies } from "@/app/utils/initializeCelestialBodies";
import { dispatchChunkRequest } from "@/app/store/middleware/simulationRequestThunk";
import {
  setIsPaused,
  setLastSimRequest,
} from "@/app/store/slices/SimulationSlice";
import { FRAME_CODE, type TimeUnit } from "@/app/constants/SimParams";
import { type FidelityBucket } from "@/app/constants/PlaybackQuality";

// Fixed sim parameters every canonical scenario shares. Same defaults both
// builders ship with so the backend request shape is identical. Exported so
// the clip staleness guard and the clip matcher compare against this single
// source of truth.
export const PRESET_EPOCH = "2024-06-05T00:00:00.000";
export const PRESET_INTEGRATOR = "rk4";
export const PRESET_TIME_UNIT: TimeUnit = "Hours";

// The request shape the backend launch path consumes. `frame` is the display
// LABEL (e.g. "Heliocentric"), not the backend code; runSimulation converts it.
// Matches what SimSetupModal stores in lastSimRequest.
export interface SimulationRequest {
  scenarioId?: string;
  mergeOnContact?: boolean;
  celestialBodyNames: string[];
  date: string;
  frame: string;
  integrator: string;
  timeStepUnit: TimeUnit;
  fidelityBucket: FidelityBucket;
}

// Single launch path shared by both builders. Mirrors SimSetupModal.handleSubmit
// exactly: initialize -> read sessionID -> store lastRequest (LABEL frame) ->
// request chunks -> unpause.
export async function runSimulation(
  dispatch: AppDispatch,
  req: SimulationRequest,
  opts?: { onRetry?: () => void },
): Promise<boolean> {
  if (req.celestialBodyNames.length === 0) return false;

  // Capture the session this run replaces BEFORE initialize wipes it, so the
  // backend can release it immediately instead of orphaning it for the full
  // idle timeout. Undefined (first run) is omitted from the body, a no-op.
  const { simulation } = store.getState();
  const previousSessionID =
    simulation.simulationParameters.simulationMetaData?.sessionID ??
    simulation.pendingReleaseSessionID;

  const pending = initializeCelestialBodies(
    dispatch,
    { ...req, frame: req.scenarioId ? "icrf" : FRAME_CODE[req.frame] ?? req.frame, previousSessionID },
    { onRetry: opts?.onRetry },
  );
  const epoch = currentLaunchEpoch();
  const ok = await pending;
  if (!ok || !isCurrentLaunch(epoch)) return false;

  const metadata = store.getState().simulation.simulationParameters.simulationMetaData;
  if (!metadata?.sessionID) return false;
  const { sessionID, effectiveStepSeconds } = metadata;

  dispatch(setLastSimRequest({ ...req, effectiveStepSeconds }));
  dispatchChunkRequest(dispatch, { sessionID });
  dispatch(setIsPaused(false));
  return true;
}
