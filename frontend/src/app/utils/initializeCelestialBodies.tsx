import {
  beginSimulationLaunch,
  finishSimulationLaunch,
} from "./simulationLaunch";
import { AppDispatch } from "@/app/store/Store";
import { isCurrentLaunch, currentLaunchSignal } from "@/app/store/launchEpoch";
import {
  computeBufferCapacity,
  maxLiveChunkSamples,
  selectBufferByteBudget,
} from "@/app/store/chunkBuffer";
import { loadSimulation } from "@/app/store/slices/SimulationSlice";
import { resetChunkRetry } from "@/app/store/middleware/simulationRequestThunk";
import { setErrorMessage } from "@/app/store/slices/RequestSlice";
import { REST_URL } from "@/app/utils/backendUrls";
import type { components } from "@/app/generated/api";

// Request/response shapes are generated from the backend OpenAPI spec, so a
// backend DTO change surfaces as a TypeScript error here rather than a silent
// runtime undefined. The explicit field reads below
// (data.celestialBodyPropertiesList, data.simulationMetaData.sessionID) are the
// drift catch: a renamed wire field fails to compile at the access site.
type InitializeRequest = components["schemas"]["SimulationRequestDTO"];
type InitializeResponse = components["schemas"]["SimulationResponseDTO"];

// Statuses that mean "the backend isn't ready yet, try again". The backend
// sleeps when idle (to stay within a small hosting budget) and the first
// request after a sleep can return 502 for a few seconds while it wakes; 503
// and 504 are transient gateway/availability blips. Everything else (429 too
// many requests, 400 bad request) is surfaced immediately.
const RETRYABLE_STATUSES = new Set([502, 503, 504]);

// Absorb the cold start: retry with growing backoff over ~20s so the first
// visitor after an idle stretch sees a short "waking up" wait, not an error.
const RETRY_DELAYS_MS = [1000, 2000, 3000, 5000, 8000];

const delay = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });

interface InitializeOptions {
  // Called once before each retry wait, so the caller can swap in a
  // "waking up" message after the first failed attempt.
  onRetry?: (nextAttempt: number) => void;
}

/**
 * Starts a simulation session. Returns true on success. On failure it surfaces
 * a plain-English message via the error toast and returns false (it does not
 * throw), so the caller can simply branch on the boolean.
 */
export const initializeCelestialBodies = async (
  dispatch: AppDispatch,
  requestBody: InitializeRequest,
  options: InitializeOptions = {},
): Promise<boolean> => {
  // A new live run supersedes any in-flight clip decode or ground-truth fetch
  // from a prior launch. Bump before the retry loop so the supersession takes
  // effect the moment the user commits, not only once the session id lands.
  const epoch = beginSimulationLaunch(dispatch);
  const signal = currentLaunchSignal();
  let loaded = false;
  try {
    // Pin the launch budget across retries, rotation and first-chunk arrival.
    const bufferByteBudget = selectBufferByteBudget();
    const capacity = computeBufferCapacity(
      requestBody.celestialBodyNames?.length ?? 0,
      bufferByteBudget,
    );
    const body: InitializeRequest = {
      ...requestBody,
      maxChunkSamples: maxLiveChunkSamples(capacity),
    };
    const maxAttempts = RETRY_DELAYS_MS.length + 1;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (!isCurrentLaunch(epoch)) return false;
      const isLastAttempt = attempt === maxAttempts - 1;
      try {
        const response = await fetch(`${REST_URL}/initialize`, {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

        if (!isCurrentLaunch(epoch)) return false;
        if (response.ok) {
          const data: InitializeResponse = await response.json();
          if (!isCurrentLaunch(epoch)) return false;
          // A fresh run cancels any pending chunk-retry timer from a prior
          // session and zeroes the attempt counter, so the backoff window only
          // ever applies to the current session's failure streak.
          resetChunkRetry();
          dispatch(
            loadSimulation({
              celestialBodyPropertiesList:
                data.celestialBodyPropertiesList ?? [],
              simulationMetaData: data.simulationMetaData
                ? {
                    bufferByteBudget,
                    sessionID: data.simulationMetaData.sessionID ?? "",
                    effectiveStepSeconds: data.simulationMetaData.effectiveStepSeconds,
                  }
                : null,
            }),
          );
          loaded = true;
          return true;
        }

        // Non-OK: retry the cold-wake / transient gateway statuses; surface
        // everything else right away.
        if (!RETRYABLE_STATUSES.has(response.status) || isLastAttempt) {
          dispatch(setErrorMessage(messageForStatus(response.status)));
          return false;
        }
      } catch (error) {
        if (!isCurrentLaunch(epoch)) return false;
        // Network-level failure (offline, DNS, connection refused). Treat as
        // transient and retry until the attempt budget is spent.
        if (isLastAttempt) {
          console.error("Failed to reach the simulator:", error);
          dispatch(
            setErrorMessage(
              "Could not reach the simulator. It may be starting up. Please try again in a moment.",
            ),
          );
          return false;
        }
      }

      options.onRetry?.(attempt + 1);
      await delay(RETRY_DELAYS_MS[attempt], signal);
    }

    return false;
  } finally {
    finishSimulationLaunch(dispatch, epoch, !loaded);
  }
};

function messageForStatus(status: number): string {
  if (status === 429) {
    return "You are sending requests a little too quickly. Please wait a moment and try again.";
  }
  if (status === 503) {
    return "The simulator is busy right now. Please try again in a minute.";
  }
  if (status === 400) {
    return "That simulation could not be set up. Please check your selection and try again.";
  }
  return "Could not start the simulation. It may be starting up. Please try again in a moment.";
}
