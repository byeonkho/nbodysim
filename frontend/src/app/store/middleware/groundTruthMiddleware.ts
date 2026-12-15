import type { Middleware } from "@reduxjs/toolkit";
import type { AppDispatch, RootState } from "@/app/store/Store";
import {
  appendChunkToBuffer,
  setActiveBody,
  setIsBodyActive,
  setCurrentTimeStepIndex,
  setLastSimRequest,
  togglePause,
  setSpeedMultiplier,
  loadSimulation,
} from "@/app/store/slices/SimulationSlice";
import {
  resetGroundTruth,
  selectActiveReference,
  setOverlayEnabled,
  setTrueTrack,
  clearTrueTrack,
} from "@/app/store/slices/GroundTruthSlice";
import { fetchGroundTruth } from "@/app/store/middleware/fetchGroundTruth";
import { buildTrueTrack, computeTrueTrackRequest } from "@/app/store/trueTrack";
import { getDevSettings } from "@/app/dev/devSettingsStore";
import { FRAME_CODE } from "@/app/constants/SimParams";
import SimConstants from "@/app/constants/SimConstants";

// Allocate more of the exact-sample budget in the direction of travel at
// high speeds. Leave at least 299 samples on the other side for the trail
// or a direction change. At 16x we consume 960 samples per second.
const TARGET_ANCHORS = 2000;
const MAX_SAMPLES_PER_INTERVAL = 720;
function leadSamples(speed: number) {
  // Playback advances at most 720 samples per throttle interval. Reserve
  // another 180 for scheduling and 0.8 seconds for a response.
  const lead =
    MAX_SAMPLES_PER_INTERVAL +
    180 +
    Math.ceil(Math.abs(speed) * SimConstants.FPS * 0.8);
  return Math.min(1700, Math.max(1000, lead));
}

function refreshInterval(speed: number) {
  // Keep the normal 3s throttle at 1x through 4x. Even at top speed,
  // allow at most one playback-driven request per 750 ms.
  const interval =
    (MAX_SAMPLES_PER_INTERVAL * 1000) / (Math.abs(speed) * SimConstants.FPS);
  return Math.max(750, Math.min(3000, interval));
}

// One fetch in flight at a time. Cleared when the thunk settles, so a failed or
// superseded fetch is retried on the next trigger. Module-level is safe: single store.
let fetchInFlight = false;
let fetchGeneration = 0;

// Minimum interval between playback-driven fetch attempts. The fetch thunk
// swallows failures by design (the overlay is a side channel), so coverage
// never advances against a dead backend and an unthrottled per-frame trigger
// would refire once per round-trip. Chunk- and focus-driven triggers are not
// throttled (they are already bounded by their own cadence).
let lastPlaybackFetchAttemptMs = 0;
let trailingRefresh: ReturnType<typeof setTimeout> | undefined;

// Test-only seam: module-level guards otherwise leak between vitest cases.
export function resetGroundTruthMiddlewareState(): void {
  if (trailingRefresh !== undefined) clearTimeout(trailingRefresh);
  trailingRefresh = undefined;
  fetchInFlight = false;
  fetchGeneration++;
  lastPlaybackFetchAttemptMs = 0;
}

type Store = { getState: () => RootState; dispatch: AppDispatch };

// Rebuilds the Tier-2 buffer for the active body from its anchors + the current
// predicted buffer, when the overlay is on and the body has anchors. Else clears.
function rebuildTrueTrack(store: Store): void {
  const state = store.getState();
  const { anchorsByBody } = state.groundTruth;
  const activeBody = selectActiveReference(state);
  const predicted = state.simulation.chunkBuffer;

  if (!activeBody || !predicted || predicted.totalTimesteps === 0) {
    if (state.groundTruth.trueTrack) store.dispatch(clearTrueTrack());
    return;
  }
  const anchors = anchorsByBody[activeBody];
  if (!anchors || anchors.length === 0) {
    if (state.groundTruth.trueTrack) store.dispatch(clearTrueTrack());
    return;
  }
  const buffer = buildTrueTrack(anchors, predicted, activeBody);
  store.dispatch(setTrueTrack({ buffer, body: activeBody }));
}

// Fetches the active body's true track for the current visible window, unless
// the overlay is off, no body is focused, a fetch is already in flight, or the
// window is already covered. Rebuilds Tier-2 when the fetch lands.
function maybeFetch(store: Store, immediate: boolean): void {
  const state = store.getState();
  const { coveredByBody } = state.groundTruth;
  const activeBody = selectActiveReference(state);
  const predicted = state.simulation.chunkBuffer;
  // Sessionless: ground truth needs only body + frame, so the overlay works
  // during preset-clip playback too. lastRequest (set by both the live path
  // and runStaticClip) carries the integration frame label.
  const lastRequest = state.simulation.simulationParameters?.lastRequest;

  // Chunk-driven refetches respect the in-flight guard (storm prevention during
  // window slides). User-driven changes (focus / overlay) bypass it so the new
  // body's drift appears after a single fetch round-trip instead of waiting for
  // the next chunk — clicks are infrequent, so they carry no storm risk.
  if (!immediate && fetchInFlight) return;
  if (!activeBody || !predicted || !lastRequest) return;

  const { currentTimeStepIndex: idx, speedMultiplier } =
    state.simulation.timeState;
  const lead = leadSamples(speedMultiplier);
  const reverse = speedMultiplier < 0;
  const trailLength = Math.max(1, getDevSettings().trailLength);
  const req = computeTrueTrackRequest(
    predicted,
    idx,
    reverse ? Math.max(trailLength, lead) : trailLength,
    reverse ? TARGET_ANCHORS - 1 - lead : lead,
    TARGET_ANCHORS,
  );
  if (!req) return;

  const cov = coveredByBody[activeBody];
  const covered =
    cov != null && cov.fromMs <= req.fromMs && cov.toMs >= req.toMs;
  if (covered) return;

  const subtractSun = lastRequest.celestialBodyNames.some(
    (n) => n.toLowerCase() === "sun",
  );
  fetchInFlight = true;
  const generation = ++fetchGeneration;
  const dispatched = store.dispatch(
    fetchGroundTruth({
      frame: FRAME_CODE[lastRequest.frame] ?? lastRequest.frame,
      body: activeBody,
      subtractSun,
      immediate,
      ...req,
    }) as never,
  ) as unknown as Promise<unknown>;
  dispatched.finally(() => {
    if (generation !== fetchGeneration) return;
    fetchInFlight = false;
    rebuildTrueTrack(store); // pick up the freshly-fetched anchors
    scheduleTrailingRefresh(store);
  });
}

function needsPlaybackCoverage(store: Store): boolean {
  const state = store.getState();
  const active = selectActiveReference(state);
  const buffer = state.simulation.chunkBuffer;
  if (!active || !buffer || buffer.totalTimesteps < 2) return false;
  const cov = state.groundTruth.coveredByBody[active];
  const idx = Math.max(
    0,
    Math.min(
      buffer.totalTimesteps - 1,
      Math.floor(state.simulation.timeState.currentTimeStepIndex),
    ),
  );
  const speed = state.simulation.timeState.speedMultiplier;
  const margin = Math.max(
    250,
    Math.ceil(Math.abs(speed) * SimConstants.FPS * 0.75),
  );
  const lo = speed < 0 ? Math.max(0, idx - margin) : idx;
  const hi = Math.min(
    buffer.totalTimesteps - 1,
    idx + (speed < 0 ? 1 : margin),
  );
  const times = buffer.referenceEpochs ?? buffer.timestamps;
  return !cov || times[lo] < cov.fromMs || times[hi] > cov.toMs;
}

// A trailing check also runs while paused. It reads the latest desired window,
// so quick seeks during a request or throttle period are never discarded.
function scheduleTrailingRefresh(store: Store): void {
  if (trailingRefresh !== undefined || !needsPlaybackCoverage(store)) return;
  const delay = Math.max(
    0,
    refreshInterval(store.getState().simulation.timeState.speedMultiplier) -
      (Date.now() - lastPlaybackFetchAttemptMs),
  );
  trailingRefresh = setTimeout(() => {
    trailingRefresh = undefined;
    if (fetchInFlight || !needsPlaybackCoverage(store)) return;
    lastPlaybackFetchAttemptMs = Date.now();
    maybeFetch(store, false);
  }, delay);
}

export const groundTruthMiddleware: Middleware =
  (store) => (next) => (action) => {
    const result = next(action);
    const typedStore = store as unknown as Store;

    // New simulation: reset both module-level guards (in-flight flag and the
    // playback throttle clock) so a new session is not throttled by the prior
    // session's last playback fetch. No eager fetch — the first fetch fires
    // once a body is focused with the overlay on (below).
    if (setLastSimRequest.match(action)) {
      resetGroundTruthMiddlewareState();
      typedStore.dispatch(resetGroundTruth());
      return result;
    }

    // New chunk: rebuild Tier-2 against the new keyframes, then fetch if the
    // visible window has slid past current coverage.
    if (appendChunkToBuffer.match(action)) {
      rebuildTrueTrack(typedStore);
      maybeFetch(typedStore, /* immediate */ false);
      return result;
    }

    // Active body changed or overlay toggled: rebuild (or clear), then fetch.
    if (
      setActiveBody.match(action) ||
      setIsBodyActive.match(action) ||
      setOverlayEnabled.match(action)
    ) {
      rebuildTrueTrack(typedStore);
      maybeFetch(typedStore, /* immediate */ true);
      return result;
    }

    // Fresh /initialize JSON (new session): clear stale Tier-2 immediately.
    if (loadSimulation.match(action)) {
      typedStore.dispatch(clearTrueTrack());
      return result;
    }

    // Playback advanced: refetch if the visible window has outrun coverage.
    // The per-frame index dispatch is the ONLY signal during preset-clip
    // playback (all chunks append at launch), where coverage otherwise
    // froze at the initial window and the overlay showed AU-scale phantom
    // drift once playback passed it. Also heals the live-session gap when
    // playback outruns the lookahead between chunk arrivals. The pre-check
    // is a few O(1) reads; maybeFetch re-verifies coverage and the
    // in-flight guard.
    if (
      (setCurrentTimeStepIndex.match(action) ||
        setSpeedMultiplier.match(action) ||
        togglePause.match(action)) &&
      needsPlaybackCoverage(typedStore)
    ) {
      const now = Date.now();
      if (
        !fetchInFlight &&
        now - lastPlaybackFetchAttemptMs >=
          refreshInterval(
            typedStore.getState().simulation.timeState.speedMultiplier,
          )
      ) {
        // A faster rate can make a previously scheduled timer obsolete.
        if (trailingRefresh !== undefined) clearTimeout(trailingRefresh);
        trailingRefresh = undefined;
        lastPlaybackFetchAttemptMs = now;
        maybeFetch(typedStore, false);
      } else {
        scheduleTrailingRefresh(typedStore);
      }
    }

    return result;
  };
