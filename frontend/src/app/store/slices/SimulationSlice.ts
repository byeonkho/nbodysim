import {applyMerger, type MergerPhase} from "../mergerHistory";
import type { Merger } from "../middleware/parseBinaryChunk";
import { gravityScenario } from "@/app/constants/GravityScenarios";
import { readPreference, writePreference } from "@/app/utils/preferences";
import {
  createAction,
  createSelector,
  createSlice,
  Middleware,
  PayloadAction,
} from "@reduxjs/toolkit";
import type { ScalePreset } from "@/app/utils/scalePipeline";
import { AppDispatch, RootState } from "@/app/store/Store";
import { dispatchChunkRequest } from "@/app/store/middleware/simulationRequestThunk";
import {
  appendChunk,
  ChunkBuffer,
  computeBufferCapacity,
  createChunkBuffer,
  getTimestampAsIsoString,
  maxLiveChunkSamples,
  selectBufferByteBudget,
} from "@/app/store/chunkBuffer";
import SimConstants, {
  BodyProperties,
  bodyProperties,
} from "@/app/constants/SimConstants";
import { StaticImageData } from "next/image";
import { selectFetchLatencyEmaMs } from "@/app/store/slices/RequestSlice";
import type { components } from "@/app/generated/api";

/** Server wire shapes, generated from backend/openapi.json. */
export type CelestialBodyWire = components["schemas"]["CelestialBodyWrapper"];
export type SimulationResponse = components["schemas"]["SimulationResponseDTO"];

interface TimeState {
  isPaused: boolean;
  speedMultiplier: number;
  currentTimeStepIndex: number;
}

export interface Vector3Simple {
  x: number;
  y: number;
  z: number;
}

// Frontend view model for a body: the server's wire fields (mass, mu, radius,
// name, orbitingBody) plus the frontend-only texture. Server fields are
// derived from the generated wire schema (CelestialBodyWire), so a backend
// rename of any of them surfaces as a compile error at every reader instead
// of a silent undefined. Kept all-optional because they're populated
// progressively: some from the /initialize JSON, mu from the binary chunk
// header (sourced from Orekit's CelestialBody.getGM()), texture from local
// assets — used by orbital-element computation in the body card.
export type CelestialBodyProperties = Partial<CelestialBodyWire> & {
  texture?: StaticImageData;
};

interface SimulationMetadata {
  bufferByteBudget?: number;
  sessionID: string;
  effectiveStepSeconds?: number;
}

// Snapshot of the most recent SimParams form submission. Surfaces as the
// real values for Frame / Integrator / Δt readouts in the top status
// strip; also feeds the BUFFER seconds calculation. Distinct from
// `simulationMetaData` (server session details).
export interface LastSimRequest {
  scenarioId?: string;
  mergeOnContact?: boolean;
  celestialBodyNames: string[];
  date: string;
  frame: string;
  integrator: string;
  timeStepUnit: string;
  effectiveStepSeconds?: number;
  /** Fidelity bucket — populated by the Sim Setup modal. Optional for
   * backwards-compat with any preserved request that pre-dates it. */
  fidelityBucket?: string;
}

interface ActiveBodyState {
  isBodyActive: boolean;
  activeBodyName: string | null;
}

export interface SimulationScale {
  name: string;
  preset: ScalePreset;
  AXES: {
    SIZE: number;
  };
}

export type CameraPreset = "top-down" | "free";

// With no Sun or Earth selected, positions are in the integration frame.
type FramePreference = "helio" | "geo";
export type DisplayFrame = FramePreference | "native";

function availableFrames(
  bodies: CelestialBodyProperties[],
): DisplayFrame | "both" {
  let sun = false;
  let earth = false;
  for (const body of bodies) {
    const name = body.name?.trim().toUpperCase();
    if (name === "EARTH") earth = true;
    if (name === "SUN") sun = true;
  }
  return sun ? (earth ? "both" : "helio") : earth ? "geo" : "native";
}

export interface SimulationParameters {
  celestialBodyPropertiesList: CelestialBodyProperties[];
  simulationMetaData: SimulationMetadata | null;
  lastRequest: LastSimRequest | null;
  showGrid: boolean;
  showAxes: boolean;
  showPlanetInfoOverlay: boolean;
  showTrails: boolean;
  showOrbitPaths: boolean;
  simulationScale: SimulationScale;
  cameraPreset: CameraPreset;
  displayFrame: DisplayFrame;
}

const CAMERA_PRESET_STORAGE_KEY = "spacesim.cameraPreset";
const DISPLAY_FRAME_STORAGE_KEY = "spacesim.displayFrame";

// SSR-safe: callers must NOT use these during module init / initialState
// construction. Reading localStorage at module-load time produces a
// different initial Redux state on server (no window → default) vs client
// (window → stored value), which causes hydration mismatches in any
// SSR'd component that displays the value (e.g. FrameCompass). Use these
// only inside a useEffect, then dispatch setDisplayFrame / setCameraPreset
// to reconcile the store. See PrefsHydrator.tsx.
export function readStoredCameraPreset(): CameraPreset | null {
  const stored = readPreference(CAMERA_PRESET_STORAGE_KEY);
  return stored === "free" || stored === "top-down" ? stored : null;
}

export function readStoredDisplayFrame(): FramePreference | null {
  const stored = readPreference(DISPLAY_FRAME_STORAGE_KEY);
  return stored === "geo" || stored === "helio" ? stored : null;
}

interface SimulationState {
  initialRoster?: CelestialBodyProperties[];
  mergerHistory: MergerPhase[];
  mergerCount: number;
  cameraResetCount: number;
  preferredFrame: FramePreference;
  availableFrames: DisplayFrame | "both";
  sessionExpired: boolean;
  // For the next live launch only. A clip must never prefetch this session.
  pendingReleaseSessionID?: string;
  activeBodyState: ActiveBodyState;
  // Body currently under the cursor in the 3D scene (hover, not click).
  // Drives the hover-expanded ghost label. Separate from activeBodyState
  // because hover is a transient preview and click is a sticky selection.
  hoveredBodyName: string | null;
  simulationParameters: SimulationParameters;
  chunkBuffer: ChunkBuffer | null;
  hasReceivedFirstChunk: boolean;
  // Number of chunks successfully appended this session. Doubles as the
  // expectedChunkIndex the client sends on the next /chunk request, so a
  // retried fetch (which never appended) asks for the same index and the
  // backend re-serves rather than advancing the cursor.
  chunksAppended: number;
  timeState: TimeState;
}

function stylizedScale(request: LastSimRequest | null): SimulationScale {
  const scenario = gravityScenario(request?.scenarioId);
  if (!scenario) return SimConstants.SCALE.LOG;
  return {
    name: "Model",
    preset: { modelExtentM: scenario.extentAu * SimConstants.AU_M },
    AXES: { SIZE: 150 },
  };
}

const initialState: SimulationState = {
  mergerHistory: [],
  mergerCount: 0,
  cameraResetCount: 0,
  preferredFrame: "helio",
  availableFrames: "native",
  sessionExpired: false,
  activeBodyState: {
    isBodyActive: false,
    activeBodyName: null,
  },
  hoveredBodyName: null,
  simulationParameters: {
    celestialBodyPropertiesList: [],
    simulationMetaData: null,
    lastRequest: null,
    showGrid: true,
    showAxes: false,
    showPlanetInfoOverlay: true,
    showTrails: true,
    showOrbitPaths: true,
    simulationScale: SimConstants.SCALE.LOG,
    cameraPreset: "top-down",
    displayFrame: "helio",
  },
  chunkBuffer: null,
  hasReceivedFirstChunk: false,
  chunksAppended: 0,
  timeState: {
    isPaused: true,
    speedMultiplier: 1,
    currentTimeStepIndex: 0,
  },
};

// This runs on every tick. Read only scalar fields, independent of how much
// history the buffer holds. A live forward edge can move on the next append.
function playbackBoundary(state: SimulationState) {
  const buffer = state.chunkBuffer;
  if (!buffer || !buffer.totalTimesteps) return null;
  const {
    currentTimeStepIndex: index,
    speedMultiplier,
    isPaused,
  } = state.timeState;
  if (speedMultiplier < 0) {
    if (index > 0) return null;
    return buffer.bufferStartTimestep > 0 ? "earliest" : "start";
  }
  if (index < buffer.totalTimesteps - 1) return null;
  if (state.simulationParameters.simulationMetaData?.sessionID) {
    return isPaused ? null : "buffering";
  }
  return state.sessionExpired ? "ended" : "complete";
}

function stopAtBoundary(state: SimulationState) {
  const edge = playbackBoundary(state);
  if (edge && edge !== "buffering") state.timeState.isPaused = true;
}

function chooseFrame(state: SimulationState, frame: FramePreference) {
  state.preferredFrame = frame;
  if (
    state.availableFrames === "both" ||
    state.simulationParameters.celestialBodyPropertiesList.length === 0
  ) {
    state.simulationParameters.displayFrame = frame;
  }
  writePreference(DISPLAY_FRAME_STORAGE_KEY, frame);
}

// The common playback tick checks only the adjacent contact boundaries.
// Rebuild frame availability and retarget the camera only when crossing one.
function syncRoster(state: SimulationState) {
  const { chunkBuffer, mergerHistory, initialRoster } = state;
  if (!chunkBuffer || !initialRoster) return;
  const index = chunkBuffer.bufferStartTimestep + state.timeState.currentTimeStepIndex;
  let count = state.mergerCount;
  while (count > 0 && mergerHistory[count - 1].timeIndex > index) count--;
  while (count < mergerHistory.length && mergerHistory[count].timeIndex <= index) {
    const { absorbed, survivor } = mergerHistory[count++];
    if (state.activeBodyState.activeBodyName?.toUpperCase() === absorbed.toUpperCase()) {
      state.activeBodyState.activeBodyName = survivor;
    }
  }
  if (count === state.mergerCount) return;
  state.mergerCount = count;
  state.hoveredBodyName = null;
  const roster = count ? mergerHistory[count - 1].bodies : initialRoster;
  state.simulationParameters.celestialBodyPropertiesList = roster;
  state.availableFrames = availableFrames(roster);
  state.simulationParameters.displayFrame = state.availableFrames === "both"
    ? state.preferredFrame : state.availableFrames;
}

interface AppendChunkPayload {
  mergers?: Merger[];
  bodyNames: string[];
  bodyCount: number;
  timestepCount: number;
  positions: Float64Array;
  timestamps: Float64Array;
  referenceEpochs?: Float64Array;
  mu: Record<string, number>;
  // Per-snapshot (E - E₀) / |E₀|. Length === timestepCount.
  deltaERelative: Float32Array;
  // null when the chunk was produced by a fixed-step integrator.
  dp853AvgStepSeconds: number | null;
  dp853AcceptRate: number | null;
}

export const simulationSlice = createSlice({
  name: "simulation",
  initialState,
  reducers: {
    loadSimulation: (
      state,
      action: PayloadAction<
        Pick<
          SimulationParameters,
          "celestialBodyPropertiesList" | "simulationMetaData"
        >
      >,
    ) => {
      // Atomic new-session swap. Wiping the chunk buffer + timeState +
      // activeBody alongside the new params prevents stale timesteps from
      // the prior session from rendering with the new scales/textures
      // (and prevents resumed playback at the old scrubber position).
      // View settings and the last request describe user preferences, not the
      // active session, so a resubmit preserves them while rebuilding session
      // state.
      state.chunkBuffer = null;
      state.mergerHistory = [];
      state.mergerCount = 0;
      state.initialRoster = undefined;
      state.sessionExpired = false;
      state.hasReceivedFirstChunk = false;
      state.chunksAppended = 0;
      state.timeState = {
        isPaused: true,
        speedMultiplier: 1,
        currentTimeStepIndex: 0,
      };
      state.activeBodyState = {
        isBodyActive: false,
        activeBodyName: null,
      };
      state.hoveredBodyName = null;

      state.availableFrames = availableFrames(
        action.payload.celestialBodyPropertiesList,
      );
      state.pendingReleaseSessionID = action.payload.simulationMetaData
        ? undefined
        : state.simulationParameters.simulationMetaData?.sessionID ??
          state.pendingReleaseSessionID;
      state.simulationParameters = {
        ...state.simulationParameters,
        ...action.payload,
        displayFrame:
          state.availableFrames === "both"
            ? state.preferredFrame
            : state.availableFrames,
      };

      if (state.simulationParameters?.celestialBodyPropertiesList) {
        state.simulationParameters.celestialBodyPropertiesList =
          state.simulationParameters.celestialBodyPropertiesList.map(
            (body: CelestialBodyProperties): CelestialBodyProperties => {
              if (body.name) {
                const upperName = body.name.trim().toUpperCase();
                const defaults: BodyProperties = bodyProperties[upperName];
                return { ...body, ...defaults };
              }
              return body;
            },
          );
      }
    },

    appendChunkToBuffer: (state, action: PayloadAction<AppendChunkPayload>) => {
      const payload = action.payload;

      // First chunk creates the buffer at the session-start capacity.
      if (state.chunkBuffer === null) {
        const byteBudget =
          state.simulationParameters.simulationMetaData?.bufferByteBudget ??
          selectBufferByteBudget();
        const capacity = computeBufferCapacity(payload.bodyCount, byteBudget);
        state.chunkBuffer = createChunkBuffer(payload.bodyNames, capacity);
        console.info(
          `[buffer] budget=${(byteBudget / 1024 / 1024) | 0}MB ` +
            `capacity=${capacity} timesteps (${payload.bodyCount} bodies)`,
        );
      }

      // Field diagnosability for the oversized-chunk clamp: a truncated
      // window otherwise looks like a mysteriously short timeline.
      if (payload.timestepCount > state.chunkBuffer.capacity) {
        console.info(
          `[buffer] chunk (${payload.timestepCount} samples) exceeds ` +
            `capacity (${state.chunkBuffer.capacity}); keeping the newest ` +
            `samples only`,
        );
      }

      const shifted = appendChunk(
        state.chunkBuffer,
        payload.positions,
        payload.timestamps,
        payload.deltaERelative,
        payload.timestepCount,
        payload.dp853AvgStepSeconds,
        payload.dp853AcceptRate,
        payload.referenceEpochs,
      );

      // If eviction occurred, slide the playback head left by the same amount
      // so the user keeps watching the same simulation moment, not a moment
      // that just got dropped from the buffer.
      if (shifted > 0) {
        state.timeState.currentTimeStepIndex = Math.max(
          0,
          state.timeState.currentTimeStepIndex - shifted,
        );
      }

      // The header describes the launch masses. Never overwrite the mass
      // of a survivor on a later transfer.
      if (!state.initialRoster && state.simulationParameters.celestialBodyPropertiesList) {
        const muMap = payload.mu;
        state.simulationParameters.celestialBodyPropertiesList =
          state.simulationParameters.celestialBodyPropertiesList.map(
            (body: CelestialBodyProperties): CelestialBodyProperties => {
              if (!body.name) return body;
              const upperName = body.name.trim().toUpperCase();
              let mu: number | undefined;
              for (const key of Object.keys(muMap)) {
                if (key.trim().toUpperCase() === upperName) {
                  const value = muMap[key];
                  if (value > 0) mu = value;
                  break;
                }
              }
              return mu !== undefined ? { ...body, mu } : body;
            },
          );
      }

      if (payload.mergers?.length) {
        const params = state.simulationParameters;
        state.initialRoster ??= params.celestialBodyPropertiesList;
        const start = state.chunkBuffer.bufferStartTimestep +
          state.chunkBuffer.totalTimesteps - payload.timestepCount;
        for (const merger of payload.mergers) {
          const before = state.mergerHistory.at(-1)?.bodies ?? state.initialRoster;
          state.mergerHistory.push(applyMerger(before, payload.bodyNames, merger, start));
        }
        if (state.mergerHistory.length === payload.bodyCount - 1) {
          state.pendingReleaseSessionID = params.simulationMetaData?.sessionID;
          params.simulationMetaData = null;
        }
      }
      syncRoster(state);
      state.hasReceivedFirstChunk = true;
      state.chunksAppended += 1;
      // The user may have selected reverse before the first sample existed.
      stopAtBoundary(state);
    },

    // Marks the live session gone WITHOUT wiping the buffer: the prefetch loop
    // stops (selectSessionID becomes undefined) but the user keeps the
    // timesteps already streamed and can still scrub them. Used by the chunk
    // thunk when the backend reports the session is gone (410) or out of sync
    // (409).
    expireSession: (state) => {
      state.simulationParameters.simulationMetaData = null;
      state.sessionExpired = true;
      stopAtBoundary(state);
    },

    togglePause: (state) => {
      if (state.timeState.isPaused) {
        const edge = playbackBoundary(state);
        if (edge === "complete" || edge === "ended") {
          state.timeState.currentTimeStepIndex = 0;
          syncRoster(state);
        } else if (edge === "start" || edge === "earliest") {
          state.timeState.speedMultiplier = Math.abs(
            state.timeState.speedMultiplier,
          );
        }
      }
      state.timeState.isPaused = !state.timeState.isPaused;
    },
    toggleShowGrid: (state) => {
      state.simulationParameters.showGrid =
        !state.simulationParameters.showGrid;
    },
    toggleShowAxes: (state) => {
      state.simulationParameters.showAxes =
        !state.simulationParameters.showAxes;
    },
    toggleShowPlanetInfoOverlay: (state) => {
      state.simulationParameters.showPlanetInfoOverlay =
        !state.simulationParameters.showPlanetInfoOverlay;
    },
    toggleShowTrails: (state) => {
      state.simulationParameters.showTrails =
        !state.simulationParameters.showTrails;
    },
    toggleShowOrbitPaths: (state) => {
      state.simulationParameters.showOrbitPaths =
        !state.simulationParameters.showOrbitPaths;
    },

    setIsPaused: (state, action: PayloadAction<boolean>) => {
      state.timeState.isPaused = action.payload;
      if (!action.payload) stopAtBoundary(state);
    },

    setCurrentTimeStepIndex: (state, action: PayloadAction<number>) => {
      state.timeState.currentTimeStepIndex = action.payload;
      syncRoster(state);
      stopAtBoundary(state);
    },
    setSpeedMultiplier: (state, action: PayloadAction<string>) => {
      const { speedMultiplier } = state.timeState;
      let newMultiplier: number = speedMultiplier;
      if (action.payload === "increase") {
        if (speedMultiplier < -1) {
          newMultiplier = speedMultiplier / 2;
        } else if (speedMultiplier === -1) {
          newMultiplier = 1;
        } else {
          newMultiplier = speedMultiplier * 2;
        }
      } else if (action.payload === "decrease") {
        if (speedMultiplier > 1) {
          newMultiplier = speedMultiplier / 2;
        } else if (speedMultiplier === 1) {
          newMultiplier = -1;
        } else {
          newMultiplier = speedMultiplier * 2;
        }
      }
      state.timeState.speedMultiplier = Math.min(
        Math.max(newMultiplier, -SimConstants.MAX_SPEED_MULTIPLIER),
        SimConstants.MAX_SPEED_MULTIPLIER,
      );
      stopAtBoundary(state);
    },
    setActiveBody: (state: SimulationState, action: PayloadAction<string>) => {
      state.activeBodyState.activeBodyName = action.payload;
      state.activeBodyState.isBodyActive = true;
    },
    resetCamera: (state) => {
      state.activeBodyState = { isBodyActive: false, activeBodyName: null };
      // Also restore the camera after panning without a tracking target.
      state.cameraResetCount++;
    },
    setHoveredBody: (state: SimulationState, action: PayloadAction<string>) => {
      state.hoveredBodyName = action.payload;
    },
    // Clear only if the named body is still the hovered one. Guards the
    // race when the cursor slides from body A to body B: A's pointer-out
    // can fire after B's pointer-over, and a blind clear would then wipe
    // B's freshly-set hover.
    clearHoveredBody: (
      state: SimulationState,
      action: PayloadAction<string>,
    ) => {
      if (state.hoveredBodyName === action.payload) {
        state.hoveredBodyName = null;
      }
    },
    setLastSimRequest: (
      state: SimulationState,
      action: PayloadAction<LastSimRequest>,
    ) => {
      const params = state.simulationParameters;
      if (action.payload.scenarioId || params.lastRequest?.scenarioId) {
        state.cameraResetCount++;
        if (params.simulationScale.preset !== "realistic") {
          params.simulationScale = stylizedScale(action.payload);
        }
      }
      params.lastRequest = action.payload;
    },
    toggleCameraPreset: (state: SimulationState) => {
      const next: CameraPreset =
        state.simulationParameters.cameraPreset === "top-down"
          ? "free"
          : "top-down";
      state.simulationParameters.cameraPreset = next;
      writePreference(CAMERA_PRESET_STORAGE_KEY, next);
    },
    setCameraPreset: (
      state: SimulationState,
      action: PayloadAction<CameraPreset>,
    ) => {
      state.simulationParameters.cameraPreset = action.payload;
      writePreference(CAMERA_PRESET_STORAGE_KEY, action.payload);
    },
    cycleDisplayFrame: (state: SimulationState) => {
      if (state.availableFrames !== "both") return;
      chooseFrame(
        state,
        state.simulationParameters.displayFrame === "helio" ? "geo" : "helio",
      );
    },
    setDisplayFrame: (state, action: PayloadAction<FramePreference>) => {
      chooseFrame(state, action.payload);
    },
    setIsBodyActive: (
      state: SimulationState,
      action: PayloadAction<boolean>,
    ) => {
      state.activeBodyState.isBodyActive = action.payload;
    },
    cycleSimulationScale: (state) => {
      const params = state.simulationParameters;
      params.simulationScale = params.simulationScale.preset === "realistic"
        ? stylizedScale(params.lastRequest)
        : SimConstants.SCALE.REALISTIC;
    },
  },
});

///////////////////////////////////////////// MIDDLEWARE /////////////////////////////////////////////

type IndexAction = { type: string; payload: number };

const PREFETCH_MIN_THRESHOLD = 1000;
const PREFETCH_SAFETY_FACTOR = 1.5;

// A failed replacement must wake prefetch even when playback cannot advance.
export const resumeRetainedStream = createAction(
  "simulation/resumeRetainedStream",
);

// Speed-aware prefetch trigger. Threshold scales with playback rate so that
// at high speedMultipliers, the next fetch is in flight well before the
// buffer empties. EMA of recent fetch latencies feeds the formula so the
// threshold adapts to actual network + compute conditions.
export const simulationUpdateDataMiddleware: Middleware =
  (store) => (next) => (action) => {
    const a = action as IndexAction;
    const resuming = resumeRetainedStream.match(action);
    if (a.type === "simulation/setCurrentTimeStepIndex" || resuming) {
      const state = store.getState() as RootState;
      const buffer = state.simulation.chunkBuffer;
      if (!buffer && !resuming) return next(action);

      const currentTimeStepIndex = resuming
        ? state.simulation.timeState.currentTimeStepIndex
        : a.payload;
      const remaining = (buffer?.totalTimesteps ?? 0) - currentTimeStepIndex;
      const speedMultiplier = Math.abs(
        state.simulation.timeState.speedMultiplier,
      );
      const fps = SimConstants.FPS;
      const fetchLatencyMs = selectFetchLatencyEmaMs(state);

      const stepsConsumedDuringFetch =
        speedMultiplier * fps * (fetchLatencyMs / 1000);
      const threshold = Math.max(
        PREFETCH_MIN_THRESHOLD,
        Math.ceil(stepsConsumedDuringFetch * PREFETCH_SAFETY_FACTOR),
      );

      if (
        remaining <= threshold &&
        (!buffer ||
          remaining <=
            buffer.capacity - maxLiveChunkSamples(buffer.capacity)) &&
        !state.request.isRequestInProgress &&
        !state.request.isLaunchInProgress
      ) {
        const sessionID = selectSessionID(state);
        if (sessionID) {
          dispatchChunkRequest(store.dispatch as AppDispatch, { sessionID });
        }
      }
    }
    return next(action);
  };

///////////////////////////////////////////// SELECTORS /////////////////////////////////////////////

export const selectChunkBuffer = (state: RootState): ChunkBuffer | null =>
  state.simulation.chunkBuffer;

export const selectTotalTimeSteps = (state: RootState): number =>
  state.simulation.chunkBuffer?.totalTimesteps ?? 0;

export const selectBufferStartTimestep = (state: RootState): number =>
  state.simulation.chunkBuffer?.bufferStartTimestep ?? 0;

export const selectCurrentTimeStepIsoString = createSelector(
  [
    (state: RootState) => state.simulation.chunkBuffer,
    (state: RootState) => state.simulation.timeState.currentTimeStepIndex,
  ],
  (buffer: ChunkBuffer | null, idx: number): string => {
    if (!buffer) return "";
    return getTimestampAsIsoString(buffer, idx);
  },
);

export const selectBodyRadiusFromName = createSelector(
  [
    (state: RootState) =>
      state.simulation.simulationParameters?.celestialBodyPropertiesList,
    (state: RootState, props: { bodyName: string }) => props.bodyName,
  ],
  (
    celestialBodyPropertiesList: CelestialBodyProperties[],
    bodyName: string,
  ): number | undefined => {
    const bodyProps: CelestialBodyProperties | undefined =
      celestialBodyPropertiesList.find(
        (cb: CelestialBodyProperties): boolean =>
          cb.name?.trim().toLowerCase() === bodyName.trim().toLowerCase(),
      );
    return bodyProps?.radius;
  },
);

export const selectShowGrid = (state: RootState) =>
  state.simulation.simulationParameters.showGrid;

export const selectShowAxes = (state: RootState) =>
  state.simulation.simulationParameters.showAxes;

export const selectShowPlanetInfoOverlay = (state: RootState) =>
  state.simulation.simulationParameters.showPlanetInfoOverlay;

export const selectShowTrails = (state: RootState) =>
  state.simulation.simulationParameters.showTrails;

export const selectShowOrbitPaths = (state: RootState) =>
  state.simulation.simulationParameters.showOrbitPaths;

export const selectSimulationScale = (state: RootState) =>
  state.simulation.simulationParameters.simulationScale;

export const selectActiveBodyName = (state: RootState) =>
  state.simulation.activeBodyState.activeBodyName;

export const selectIsBodyActive = (state: RootState) =>
  state.simulation.activeBodyState.isBodyActive;

export const selectHoveredBodyName = (state: RootState) =>
  state.simulation.hoveredBodyName;

export const selectCurrentTimeStepIndex = (state: RootState) =>
  state.simulation.timeState.currentTimeStepIndex;

export const selectCelestialBodyPropertiesList = (state: RootState) =>
  state.simulation.simulationParameters?.celestialBodyPropertiesList;

export const selectIsPaused = (state: RootState) =>
  state.simulation.timeState.isPaused;

export const selectSpeedMultiplier = (state: RootState) =>
  state.simulation.timeState.speedMultiplier;

export const selectSessionID = (state: RootState) =>
  state.simulation.simulationParameters?.simulationMetaData?.sessionID;

export const selectLastSimRequest = (state: RootState) =>
  state.simulation.simulationParameters?.lastRequest;

export const selectCameraPreset = (state: RootState) =>
  state.simulation.simulationParameters?.cameraPreset ?? "top-down";

export const selectPlaybackBoundary = (state: RootState) =>
  playbackBoundary(state.simulation);

export const selectCanCycleFrame = (state: RootState) =>
  state.simulation.availableFrames === "both";

export const selectFrameLabel = (state: RootState) => {
  const { displayFrame, lastRequest } = state.simulation.simulationParameters;
  if (displayFrame === "native")
    return lastRequest?.frame ?? "Simulation frame";
  return displayFrame === "geo" ? "Geocentric" : "Heliocentric";
};

export const selectDisplayFrame = (state: RootState): DisplayFrame =>
  state.simulation.simulationParameters?.displayFrame ?? "helio";

export const selectHasReceivedFirstChunk = (state: RootState): boolean =>
  state.simulation.hasReceivedFirstChunk;

// True once anything is on screen: a live session exists, or a clip/live run
// has loaded its first chunk. A static clip carries no session
// (simulationMetaData: null), so the session check alone would miss it. Used
// to gate first-load autorun so it never paints over an already-loaded sim.
export const selectHasActiveSimulation = (state: RootState): boolean =>
  !!state.simulation.simulationParameters?.simulationMetaData?.sessionID ||
  state.simulation.hasReceivedFirstChunk;

export const {
  loadSimulation,
  appendChunkToBuffer,
  expireSession,
  togglePause,
  toggleShowGrid,
  toggleShowAxes,
  toggleShowPlanetInfoOverlay,
  toggleShowTrails,
  toggleShowOrbitPaths,
  setIsPaused,
  cycleSimulationScale,
  setSpeedMultiplier,
  setCurrentTimeStepIndex,
  setActiveBody,
  resetCamera,
  setHoveredBody,
  clearHoveredBody,
  setIsBodyActive,
  setLastSimRequest,
  toggleCameraPreset,
  setCameraPreset,
  cycleDisplayFrame,
  setDisplayFrame,
} = simulationSlice.actions;

export default simulationSlice.reducer;
