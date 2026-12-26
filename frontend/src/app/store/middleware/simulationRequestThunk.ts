// Thunk that fetches the next simulation chunk over HTTP, decodes it off-thread
// via the zstd worker, and dispatches the parsed payload into Redux.

import { currentLaunchEpoch, isCurrentLaunch } from "@/app/store/launchEpoch";
import { computeBufferCapacity, maxLiveChunkSamples } from "@/app/store/chunkBuffer";
import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  appendChunkToBuffer,
  expireSession,
} from "@/app/store/slices/SimulationSlice";
import {
  recordFetchLatency,
  setErrorMessage,
  setRequestInProgress,
} from "@/app/store/slices/RequestSlice";
import { REST_URL } from "@/app/utils/backendUrls";
import type { AppDispatch, RootState } from "@/app/store/Store";
import type { ChunkPayload } from "./decodeChunk";
import type { DecodeResponse } from "./zstdWorker";
import { computeBackoffMs, MAX_CHUNK_RETRY_ATTEMPTS } from "./chunkBackoff";

// Wait for the worker to boot before transferring ownership of a chunk. If
// startup fails, the original buffer is still available for local decoding.
let workerStartup: Promise<Worker | null> | undefined;
let failedWorkerEpoch: number | undefined;
let decodeIdCounter = 0;
const pendingDecodes = new Map<
  number,
  { resolve: (value: ChunkPayload) => void; reject: (reason: Error) => void }
>();

function startDecoderWorker(): Promise<Worker | null> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./zstdWorker.ts", import.meta.url), { type: "module" });
    } catch (error) {
      console.warn("Decoder worker could not start", error);
      failedWorkerEpoch = currentLaunchEpoch();
      resolve(null);
      return;
    }

    function unavailable(reason: string) {
      console.warn("Decoder worker unavailable", reason);
      clearTimeout(timeout);
      worker.onerror = worker.onmessageerror = worker.onmessage = null;
      worker.terminate();
      failedWorkerEpoch = currentLaunchEpoch();
      workerStartup = Promise.resolve(null);
      resolve(null);
      // Already transferred buffers must be recovered by the chunk retry.
      for (const pending of pendingDecodes.values()) {
        pending.reject(new Error("The decoder worker stopped."));
      }
      pendingDecodes.clear();
    }
    const timeout = setTimeout(() => unavailable("Startup timed out"), 15_000);
    worker.onerror = (event) => {
      event.preventDefault();
      unavailable(event.message || "Worker error");
    };
    worker.onmessageerror = () => unavailable("Unreadable worker message");
    worker.onmessage = ({ data }: MessageEvent<DecodeResponse>) => {
      if ("state" in data) {
        if (data.state === "unavailable") unavailable("Decoder initialization failed");
        else {
          clearTimeout(timeout);
          resolve(worker);
        }
        return;
      }
      const pending = pendingDecodes.get(data.id);
      if (!pending) return;
      pendingDecodes.delete(data.id);
      if ("error" in data) pending.reject(new Error(data.error));
      else pending.resolve(data.payload);
    };
  });
}

export async function decodeSimulationChunk(buffer: ArrayBuffer): Promise<ChunkPayload> {
  // A broken worker falls back for this run. A later launch gets one fresh
  // attempt, while a healthy worker stays shared across launches.
  if (failedWorkerEpoch !== undefined && !isCurrentLaunch(failedWorkerEpoch)) {
    workerStartup = undefined;
    failedWorkerEpoch = undefined;
  }
  workerStartup ??= startDecoderWorker();
  const worker = await workerStartup;
  if (!worker) {
    const { decodeChunk } = await import("./decodeChunk");
    return decodeChunk(buffer);
  }
  const id = ++decodeIdCounter;
  return new Promise((resolve, reject) => {
    pendingDecodes.set(id, { resolve, reject });
    try {
      worker.postMessage({ id, buffer }, [buffer]);
    } catch (error) {
      pendingDecodes.delete(id);
      reject(error);
    }
  });
}

interface RequestRunSimulationArgs {
  sessionID: string;
}

export const requestRunSimulation = createAsyncThunk<
  void,
  RequestRunSimulationArgs,
  { state: RootState }
>(
  "simulation/requestChunk",
  async ({ sessionID }, { dispatch, getState, signal }) => {
    const epoch = currentLaunchEpoch();
    const ownsRequest = () =>
      !signal.aborted &&
      isCurrentLaunch(epoch) &&
      getState().simulation.simulationParameters?.simulationMetaData
        ?.sessionID === sessionID;
    if (!ownsRequest()) return;
    dispatch(setRequestInProgress(true));
    const tStart = performance.now();
    // The retry coordinator re-enters through dispatchChunkRequest, which is
    // typed to the app store's dispatch. The thunk's own dispatch is that same
    // store dispatch (only the thunk-extra-arg generic differs), so narrow it
    // once here for the retry helpers rather than typing the whole thunk to a
    // concrete AppDispatch (which would reject the minimal store used in tests).
    const appDispatch = dispatch as AppDispatch;

    try {
      // The index of the chunk we want next = how many we've appended. On a
      // retried fetch (the prior one failed before appending) this is unchanged,
      // so the server re-serves that chunk instead of advancing the cursor.
      const expectedChunkIndex = getState().simulation.chunksAppended;
      const response = await fetch(`${REST_URL}/chunk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionID, expectedChunkIndex }),
        signal,
      });

      if (!ownsRequest()) return;

      // Terminal: the session is gone (410, idle-evicted or released on
      // resubmit) or the cursors are out of step (409). Retrying recovers
      // neither; clear the session so the prefetch loop stops and prompt a
      // fresh run.
      if (response.status === 410 || response.status === 409) {
        resetChunkRetry();
        dispatch(setRequestInProgress(false));
        dispatch(expireSession());
        dispatch(
          setErrorMessage(
            response.status === 410
              ? "This simulation timed out. Press Run to start it again."
              : "The simulation got out of sync. Press Run to start it again.",
          ),
        );
        return;
      }

      // Rate limited: back off (honoring Retry-After when present).
      if (response.status === 429) {
        const retryAfter = response.headers.get("Retry-After");
        const seconds = retryAfter ? parseInt(retryAfter, 10) : null;
        const delayMs =
          seconds && !Number.isNaN(seconds) ? seconds * 1000 : undefined;
        scheduleRetryOrGiveUp(
          appDispatch,
          sessionID,
          "The simulator is busy. Trying again in a moment.",
          delayMs,
        );
        return;
      }

      if (!response.ok) {
        // 5xx: transient, back off. Other 4xx (e.g. 400): terminal error.
        if (response.status >= 500) {
          scheduleRetryOrGiveUp(
            appDispatch,
            sessionID,
            "Reconnecting to the simulator.",
          );
          return;
        }
        resetChunkRetry();
        dispatch(setRequestInProgress(false));
        dispatch(expireSession());
        dispatch(
          setErrorMessage(
            "Could not load more of the simulation. Press Run to try again.",
          ),
        );
        return;
      }

      const buffer = await response.arrayBuffer();
      if (!ownsRequest()) return;
      const messageData = await decodeSimulationChunk(buffer);

      if (!ownsRequest()) return;

      // A good chunk ends any failure streak.
      resetChunkRetry();

      const elapsedMs = performance.now() - tStart;
      dispatch(recordFetchLatency(elapsedMs));
      dispatch(setRequestInProgress(false));
      const { chunkBuffer, timeState, simulationParameters } =
        getState().simulation;
      const budget = simulationParameters.simulationMetaData?.bufferByteBudget;
      if (budget !== undefined) {
        const capacity =
          chunkBuffer?.capacity ??
          computeBufferCapacity(messageData.bodyCount, budget);
        if (messageData.timestepCount > maxLiveChunkSamples(capacity)) {
          dispatch(expireSession());
          dispatch(
            setErrorMessage(
              "This run is too large for this device. Try fewer bodies or a lower playback quality.",
            ),
          );
          return;
        }
        // A rewind while fetching can remove the room reserved by prefetch.
        // Leave chunksAppended unchanged so the next eligible request replays
        // this index from the server cache without retaining another payload.
        if (
          chunkBuffer &&
          chunkBuffer.totalTimesteps + messageData.timestepCount - capacity >
            timeState.currentTimeStepIndex
        )
          return;
      }
      // With one survivor there are no relative motions left to simulate.
      // Make the last impact the replay boundary, even on a prefetched chunk.
      const { mergers } = messageData;
      const last = mergers?.at(-1);
      const complete =
        last &&
        mergers &&
        getState().simulation.mergerHistory.length + mergers.length ===
          messageData.bodyCount - 1;
      const samples = complete ? last.sample + 1 : messageData.timestepCount;
      dispatch(
        appendChunkToBuffer({
          mergers,
          bodyNames: messageData.bodyNames,
          bodyCount: messageData.bodyCount,
          timestepCount: samples,
          positions: messageData.positions.subarray(
            0,
            samples * messageData.bodyCount * 6,
          ),
          timestamps: messageData.timestamps.subarray(0, samples),
          referenceEpochs: messageData.referenceEpochs?.subarray(0, samples),
          mu: messageData.mu,
          deltaERelative: messageData.deltaERelative.subarray(0, samples),
          dp853AvgStepSeconds: messageData.dp853AvgStepSeconds,
          dp853AcceptRate: messageData.dp853AcceptRate,
        }),
      );
    } catch (err) {
      if (!ownsRequest()) return;
      // Aborted by dispatchChunkRequest when a newer request supersedes
      // this one — silent, not a user-facing error. The superseder set
      // isRequestInProgress(true) synchronously at dispatch, before this
      // catch runs (the abort rejection lands a microtask later), and owns
      // the flag from here: resetting it would knock it back to false
      // mid-flight and re-open the prefetch gate to duplicate requests.
      if (signal.aborted) {
        return;
      }
      // An AbortError without our signal aborted has no superseder owning
      // the flag (e.g. the browser tearing down fetches on navigation):
      // reset the flag, stay silent, no retry.
      if (
        err instanceof Error &&
        (err.name === "AbortError" || err.name === "CanceledError")
      ) {
        dispatch(setRequestInProgress(false));
        return;
      }
      // Network error or decode failure: transient. Back off (leaving
      // isRequestInProgress true so the prefetch middleware does not also
      // re-fire) instead of surfacing a terminal error.
      scheduleRetryOrGiveUp(
        appDispatch,
        sessionID,
        "Lost the connection to the simulator. Trying again.",
      );
    }
  },
);

// Module-level handle on the most recent in-flight chunk dispatch. Used
// by dispatchChunkRequest to abort a superseded request (e.g. user
// resubmits while a chunk is still in flight). createAsyncThunk's
// dispatch return-value carries .abort() which signals AbortSignal on
// the thunk — the fetch above wires `signal` so the network round-trip
// terminates immediately.
let currentChunkDispatch:
  (Promise<unknown> & { abort: (reason?: string) => void }) | null = null;

export function cancelChunkStream(): void {
  currentChunkDispatch?.abort("new launch");
  currentChunkDispatch = null;
  resetChunkRetry();
}

export function dispatchChunkRequest(
  dispatch: AppDispatch,
  args: RequestRunSimulationArgs,
) {
  if (currentChunkDispatch) {
    currentChunkDispatch.abort("superseded");
  }
  currentChunkDispatch = dispatch(requestRunSimulation(args));
  return currentChunkDispatch;
}

// ── Backoff retry coordinator ──────────────────────────────────────────────
// A single pending retry timer + attempt counter for the chunk fetch, at module
// scope (like currentChunkDispatch): imperative timing state, not render state.
// The timer drives retries independent of playback-index dispatches, so it
// recovers a stall at the buffer end; keeping isRequestInProgress true during
// the wait suppresses the prefetch middleware's per-frame re-fire (no hammer).
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;

function scheduleChunkRetry(
  dispatch: AppDispatch,
  sessionID: string,
  delayMs?: number,
) {
  if (retryTimer !== null) return; // a retry is already armed
  const delay = delayMs ?? computeBackoffMs(retryAttempt);
  retryAttempt += 1;
  const epoch = currentLaunchEpoch();
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (isCurrentLaunch(epoch)) dispatchChunkRequest(dispatch, { sessionID });
  }, delay);
}

// Cancel any pending retry and zero the counter. Called on a successful fetch
// and at launch so a fresh run starts clean.
export function resetChunkRetry() {
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  retryAttempt = 0;
}

// Test accessor for the current attempt count.
export function chunkRetryAttempts(): number {
  return retryAttempt;
}

// Arm the next backoff retry, or give up once the attempt budget is spent.
// The transient path leaves isRequestInProgress true; give-up resets it.
function scheduleRetryOrGiveUp(
  dispatch: AppDispatch,
  sessionID: string,
  retryingMessage: string,
  delayMs?: number,
) {
  if (retryAttempt >= MAX_CHUNK_RETRY_ATTEMPTS) {
    resetChunkRetry();
    dispatch(setRequestInProgress(false));
    dispatch(expireSession());
    dispatch(
      setErrorMessage("Could not reach the simulator. Press Run to try again."),
    );
    return;
  }
  dispatch(setErrorMessage(retryingMessage));
  scheduleChunkRetry(dispatch, sessionID, delayMs);
}
