import type { Middleware } from "@reduxjs/toolkit";
import type { AppDispatch, RootState } from "@/app/store/Store";
import {
  appendChunkToBuffer,
  resetCamera,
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
  setReferenceUnavailable,
  selectActiveReference,
  setOverlayEnabled,
  setTrueTrack,
  clearTrueTrack,
} from "@/app/store/slices/GroundTruthSlice";
import { fetchGroundTruth } from "@/app/store/middleware/fetchGroundTruth";
import { computeBackoffMs } from "./chunkBackoff";
import {
  buildTrueTrack,
  computeTrueTrackRequest,
  referenceRange,
} from "@/app/store/trueTrack";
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

// One automatic request at a time. User focus can supersede it, but even
// a fresh simulation shares the endpoint's server-imposed cooldown.
let fetchInFlight = false;
let fetchGeneration = 0;
let serverDeadline = 0;
let retryAt = 0;
let failures = 0;
let lastPlaybackFetchAttemptMs = 0;
let trailingRefresh: ReturnType<typeof setTimeout> | undefined;
let scheduledAt = 0;

function cancelTimer() {
  if (trailingRefresh !== undefined) clearTimeout(trailingRefresh);
  trailingRefresh = undefined;
}

function resetSession() {
  cancelTimer();
  fetchInFlight = false;
  fetchGeneration++;
  lastPlaybackFetchAttemptMs = retryAt = failures = 0;
}

export function resetGroundTruthMiddlewareState(): void {
  resetSession();
  serverDeadline = 0;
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

  if (!activeBody || !predicted || !lastRequest) return;
  if (state.groundTruth.unavailableByBody[activeBody]) return;
  if (!immediate && fetchInFlight) return;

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
  cancelTimer();
  retryAt = 0;
  if (!immediate) lastPlaybackFetchAttemptMs = Date.now();
  fetchInFlight = true;
  const generation = ++fetchGeneration;
  const dispatched = store.dispatch(
    fetchGroundTruth({
      frame: FRAME_CODE[lastRequest.frame] ?? lastRequest.frame,
      body: activeBody,
      subtractSun,
      immediate,
      ...req,
    }),
  );
  dispatched.then((result) => {
    const failure = fetchGroundTruth.rejected.match(result)
      ? result.payload
      : undefined;
    if (failure) serverDeadline = Math.max(serverDeadline, failure.retryAt);
    if (generation !== fetchGeneration) return;
    fetchInFlight = false;
    if (failure) {
      if (failure.permanent) {
        failures = 0;
        store.dispatch(setReferenceUnavailable(activeBody));
      } else if (selectActiveReference(store.getState()) === activeBody) {
        retryAt = Date.now() + computeBackoffMs(failures++);
      }
    } else {
      failures = 0;
      rebuildTrueTrack(store);
    }
    refresh(store);
  });
}

function needsPlaybackCoverage(store: Store): boolean {
  const state = store.getState();
  const active = selectActiveReference(state);
  const buffer = state.simulation.chunkBuffer;
  if (!active || !buffer || state.groundTruth.unavailableByBody[active])
    return false;
  const { first, last } = referenceRange(buffer);
  const cov = state.groundTruth.coveredByBody[active];
  const idx = Math.max(
    0,
    Math.min(
      buffer.totalTimesteps - 1,
      Math.floor(state.simulation.timeState.currentTimeStepIndex),
    ),
  );
  if (idx < first || idx > last) return false;
  const speed = state.simulation.timeState.speedMultiplier;
  const margin = Math.max(
    250,
    Math.ceil(Math.abs(speed) * SimConstants.FPS * 0.75),
  );
  const lo = speed < 0 ? Math.max(first, idx - margin) : idx;
  const hi = Math.min(last, idx + (speed < 0 ? 1 : margin));
  const times = buffer.referenceEpochs ?? buffer.timestamps;
  return !cov || times[lo] < cov.fromMs || times[hi] > cov.toMs;
}

// All triggers, including chunk arrivals, share a deadline and one timer.
// A paused seek during a request is rechecked against the latest position.
function refresh(store: Store, immediate = false) {
  if (!immediate && (fetchInFlight || !needsPlaybackCoverage(store))) return;
  const now = Date.now();
  const interval = refreshInterval(
    store.getState().simulation.timeState.speedMultiplier,
  );
  const due = Math.max(
    serverDeadline,
    retryAt || (immediate ? 0 : lastPlaybackFetchAttemptMs + interval),
  );
  if (due <= now) {
    maybeFetch(store, immediate);
    return;
  }
  if (trailingRefresh !== undefined && scheduledAt === due) return;
  cancelTimer();
  scheduledAt = due;
  trailingRefresh = setTimeout(
    () => {
      trailingRefresh = undefined;
      refresh(store);
    },
    Math.min(due - now, 2_147_483_647),
  );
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
      resetSession();
      typedStore.dispatch(resetGroundTruth());
      return result;
    }

    // New chunk: rebuild Tier-2 against the new keyframes, then fetch if the
    // visible window has slid past current coverage.
    if (appendChunkToBuffer.match(action)) {
      rebuildTrueTrack(typedStore);
      refresh(typedStore);
      return result;
    }

    // Active body changed or overlay toggled: rebuild (or clear), then fetch.
    if (
      setActiveBody.match(action) ||
      resetCamera.match(action) ||
      setIsBodyActive.match(action) ||
      setOverlayEnabled.match(action)
    ) {
      rebuildTrueTrack(typedStore);
      cancelTimer();
      if (selectActiveReference(typedStore.getState()))
        refresh(typedStore, true);
      return result;
    }

    // Fresh /initialize JSON (new session): clear stale Tier-2 immediately.
    if (loadSimulation.match(action)) {
      typedStore.dispatch(clearTrueTrack());
      return result;
    }

    if (
      setCurrentTimeStepIndex.match(action) ||
      setSpeedMultiplier.match(action) ||
      togglePause.match(action)
    )
      refresh(typedStore);

    return result;
  };
