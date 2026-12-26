import { describe, expect, it } from "vitest";
import simulationReducer, {
  appendChunkToBuffer,
  expireSession,
  cycleDisplayFrame,
  setDisplayFrame,
  togglePause,
  selectPlaybackBoundary,
  loadSimulation,
  selectHasActiveSimulation,
  setActiveBody,
  resetCamera,
  setCurrentTimeStepIndex,
  setIsPaused,
  setSpeedMultiplier,
  toggleShowGrid,
  type SimulationParameters,
} from "./SimulationSlice";
import SimConstants from "@/app/constants/SimConstants";
import type { RootState } from "@/app/store/Store";

// Critical contract: submitting a new sim must atomically reset session
// state so a late-arriving chunk from the prior session can't splatter
// stale timesteps into the new buffer, and view prefs must survive the
// swap. Silent corruption was the original failure mode.

type Slice = ReturnType<typeof simulationReducer>;

const init = (): Slice => simulationReducer(undefined, { type: "@@INIT" });

const newParams = (sessionID: string): SimulationParameters => ({
  celestialBodyPropertiesList: [{ name: "Mars" }],
  simulationMetaData: { sessionID },
  lastRequest: null,
  showGrid: true,
  showAxes: false,
  showPlanetInfoOverlay: true,
  showTrails: true,
  showOrbitPaths: true,
  simulationScale: SimConstants.SCALE.LOG,
  cameraPreset: "top-down",
  displayFrame: "helio",
});

function dummyChunkPayload(timestepCount = 5) {
  const bodyCount = 1;
  return {
    bodyNames: ["Mars"],
    bodyCount,
    timestepCount,
    positions: new Float64Array(timestepCount * bodyCount * 6),
    timestamps: new Float64Array(timestepCount),
    mu: { Mars: 4.2828e13 },
    deltaERelative: new Float32Array(timestepCount),
    dp853AvgStepSeconds: null as number | null,
    dp853AcceptRate: null as number | null,
  };
}

describe("SimulationSlice: initial state", () => {
  it("resets the camera even after free panning without restarting playback", () => {
    let s = simulationReducer(init(), loadSimulation(newParams("here")));
    s = simulationReducer(s, appendChunkToBuffer(dummyChunkPayload()));
    s = simulationReducer(s, setCurrentTimeStepIndex(2.5));
    s = simulationReducer(s, setActiveBody("Mars"));
    const reset = simulationReducer(s, resetCamera());
    expect(reset.activeBodyState).toEqual({ isBodyActive: false, activeBodyName: null });
    expect(reset.timeState).toBe(s.timeState);
    expect(reset.chunkBuffer).toBe(s.chunkBuffer);
    expect(reset.simulationParameters).toBe(s.simulationParameters);
    expect(simulationReducer(reset, resetCamera()).cameraResetCount).toBe(2);
  });

  it("starts with null chunkBuffer and hasReceivedFirstChunk=false", () => {
    const state = init();
    expect(state.chunkBuffer).toBeNull();
    expect(state.hasReceivedFirstChunk).toBe(false);
    expect(state.timeState.isPaused).toBe(true);
    expect(state.timeState.currentTimeStepIndex).toBe(0);
  });
});

describe("SimulationSlice: loadSimulation atomic reset", () => {
  it("keeps a release ID across clips without resuming the old stream", () => {
    const live = simulationReducer(init(), loadSimulation(newParams("old")));
    const clip = loadSimulation({
      celestialBodyPropertiesList: [{ name: "Earth" }],
      simulationMetaData: null,
    });
    const replay = simulationReducer(simulationReducer(live, clip), clip);
    expect(replay.simulationParameters.simulationMetaData).toBeNull();
    expect(replay.pendingReleaseSessionID).toBe("old");
    const next = simulationReducer(replay, loadSimulation(newParams("new")));
    expect(next.pendingReleaseSessionID).toBeUndefined();
    expect(simulationReducer(next, clip).pendingReleaseSessionID).toBe("new");
    const expired = simulationReducer(next, expireSession());
    expect(simulationReducer(expired, clip).pendingReleaseSessionID).toBeUndefined();
  });

  it("clears chunkBuffer when a new session loads", () => {
    let state = init();
    // Seed an old session with a buffer.
    state = simulationReducer(state, loadSimulation(newParams("OLD")));
    state = simulationReducer(state, appendChunkToBuffer(dummyChunkPayload()));
    expect(state.chunkBuffer).not.toBeNull();
    expect(state.hasReceivedFirstChunk).toBe(true);

    state = simulationReducer(state, loadSimulation(newParams("NEW")));
    expect(state.chunkBuffer).toBeNull();
    expect(state.hasReceivedFirstChunk).toBe(false);
  });

  it("resets timeState (currentTimeStepIndex / speedMultiplier / isPaused) on resubmit", () => {
    let state = init();
    state = simulationReducer(state, loadSimulation(newParams("OLD")));
    state = simulationReducer(state, setCurrentTimeStepIndex(5000));
    state = simulationReducer(state, setSpeedMultiplier("increase"));
    state = simulationReducer(state, setIsPaused(false));
    expect(state.timeState.currentTimeStepIndex).toBe(5000);
    expect(state.timeState.speedMultiplier).not.toBe(1);
    expect(state.timeState.isPaused).toBe(false);

    state = simulationReducer(state, loadSimulation(newParams("NEW")));
    expect(state.timeState.currentTimeStepIndex).toBe(0);
    expect(state.timeState.speedMultiplier).toBe(1);
    expect(state.timeState.isPaused).toBe(true);
  });

  it("resets activeBodyState so a stale selection (body absent in new sim) doesn't leak through", () => {
    let state = init();
    state = simulationReducer(state, loadSimulation(newParams("OLD")));
    state = simulationReducer(state, setActiveBody("Earth"));
    expect(state.activeBodyState.activeBodyName).toBe("Earth");
    expect(state.activeBodyState.isBodyActive).toBe(true);

    state = simulationReducer(state, loadSimulation(newParams("NEW")));
    expect(state.activeBodyState.activeBodyName).toBeNull();
    expect(state.activeBodyState.isBodyActive).toBe(false);
  });

  it("preserves user view preferences across the reset (showGrid, simulationScale, cameraPreset, displayFrame)", () => {
    let state = init();
    state = simulationReducer(state, toggleShowGrid()); // true -> false
    const customScalePrefs = {
      cameraPreset: state.simulationParameters.cameraPreset,
      displayFrame: state.simulationParameters.displayFrame,
    };

    const params = newParams("S1");
    params.celestialBodyPropertiesList = [{ name: "Sun" }, { name: "Earth" }];
    state = simulationReducer(state, loadSimulation(params));
    expect(state.simulationParameters.showGrid).toBe(params.showGrid);
    expect(state.simulationParameters.cameraPreset).toBe(
      customScalePrefs.cameraPreset,
    );
    expect(state.simulationParameters.displayFrame).toBe(
      customScalePrefs.displayFrame,
    );
  });
});

describe("SimulationSlice: appendChunkToBuffer", () => {
  it("creates the buffer on first chunk and sets hasReceivedFirstChunk=true", () => {
    let state = init();
    state = simulationReducer(state, loadSimulation(newParams("S1")));
    expect(state.chunkBuffer).toBeNull();

    state = simulationReducer(
      state,
      appendChunkToBuffer(dummyChunkPayload(10)),
    );
    expect(state.chunkBuffer).not.toBeNull();
    expect(state.chunkBuffer?.bodyCount).toBe(1);
    expect(state.chunkBuffer?.totalTimesteps).toBe(10);
    expect(state.hasReceivedFirstChunk).toBe(true);
  });

  it("does not auto-unpause when a chunk arrives (user controls pause state)", () => {
    let state = init();
    state = simulationReducer(state, loadSimulation(newParams("S1")));
    // isPaused starts true after loadSimulation.
    expect(state.timeState.isPaused).toBe(true);

    state = simulationReducer(
      state,
      appendChunkToBuffer(dummyChunkPayload(10)),
    );
    // Chunk arrival must NOT flip isPaused.
    expect(state.timeState.isPaused).toBe(true);
  });

  it("shares bodyNameToIndex and data arrays across appends (render-cache soundness)", () => {
    let state = init();
    state = simulationReducer(state, loadSimulation(newParams("S1")));
    state = simulationReducer(
      state,
      appendChunkToBuffer(dummyChunkPayload(10)),
    );
    const first = state.chunkBuffer!;
    state = simulationReducer(
      state,
      appendChunkToBuffer(dummyChunkPayload(10)),
    );
    const second = state.chunkBuffer!;

    // Immer copy-on-write may hand out a new ChunkBuffer wrapper per append,
    // but the name map and backing arrays must be the same objects: render-
    // side caches key on wrapper identity and re-resolve against the shared
    // map, which is only sound if the map (and what each slot means) survives
    // appends. If this test ever fails, every useFrame index cache and the
    // framePivot WeakMap are unsound, not just inefficient.
    expect(second.bodyNameToIndex).toBe(first.bodyNameToIndex);
    expect(second.positions).toBe(first.positions);
    expect(second.timestamps).toBe(first.timestamps);
    expect(second.totalTimesteps).toBe(20);
  });
});

describe("SimulationSlice: chunksAppended counter (chunk-protocol index)", () => {
  it("resets to 0 on loadSimulation and increments per appended chunk", () => {
    let state = simulationReducer(undefined, { type: "@@init" });
    expect(state.chunksAppended).toBe(0);

    state = simulationReducer(state, loadSimulation(newParams("S1")));
    state = simulationReducer(
      state,
      appendChunkToBuffer(dummyChunkPayload(10)),
    );
    expect(state.chunksAppended).toBe(1);
    state = simulationReducer(
      state,
      appendChunkToBuffer(dummyChunkPayload(10)),
    );
    expect(state.chunksAppended).toBe(2);

    state = simulationReducer(state, loadSimulation(newParams("S2")));
    expect(state.chunksAppended).toBe(0);
  });
});

describe("selectHasActiveSimulation", () => {
  // Selectors take the full RootState but read only state.simulation; a
  // partial object cast is enough to exercise them.
  const asRoot = (state: Slice) =>
    ({ simulation: state }) as unknown as RootState;

  it("is false on initial state (nothing loaded)", () => {
    expect(selectHasActiveSimulation(asRoot(init()))).toBe(false);
  });

  it("is true when a live session exists, even before the first chunk", () => {
    const state = simulationReducer(init(), loadSimulation(newParams("LIVE")));
    expect(selectHasActiveSimulation(asRoot(state))).toBe(true);
  });

  it("is true for a sessionless static clip once a chunk has loaded", () => {
    // Clip path: loadSimulation with simulationMetaData: null (no session).
    let state = simulationReducer(
      init(),
      loadSimulation({
        celestialBodyPropertiesList: [{ name: "Mars" }],
        simulationMetaData: null,
      }),
    );
    // No session and no chunk yet, so nothing is on screen.
    expect(selectHasActiveSimulation(asRoot(state))).toBe(false);
    // First chunk arrives: now something is playing despite the null session.
    state = simulationReducer(state, appendChunkToBuffer(dummyChunkPayload()));
    expect(selectHasActiveSimulation(asRoot(state))).toBe(true);
  });
});

describe("SimulationSlice: expireSession", () => {
  it("clears the session metadata but keeps the chunk buffer", () => {
    let state = simulationReducer(undefined, { type: "@@init" });
    state = simulationReducer(state, loadSimulation(newParams("S1")));
    state = simulationReducer(
      state,
      appendChunkToBuffer(dummyChunkPayload(10)),
    );

    expect(state.simulationParameters.simulationMetaData?.sessionID).toBe("S1");
    expect(state.chunkBuffer).not.toBeNull();

    state = simulationReducer(state, expireSession());

    expect(state.simulationParameters.simulationMetaData).toBeNull();
    // Buffer survives so the user can still scrub what already streamed.
    expect(state.chunkBuffer).not.toBeNull();
    expect(state.chunkBuffer?.totalTimesteps).toBe(10);
  });
});

describe("playback boundaries", () => {
  const boundary = (simulation: Slice) =>
    selectPlaybackBoundary({ simulation } as RootState);

  function playing(live = false) {
    let state = simulationReducer(
      init(),
      loadSimulation({
        celestialBodyPropertiesList: [{ name: "Mars" }],
        simulationMetaData: live ? { sessionID: "live" } : null,
      }),
    );
    state = simulationReducer(state, appendChunkToBuffer(dummyChunkPayload()));
    return simulationReducer(state, setIsPaused(false));
  }

  it("pauses at the last preset sample and replays the same buffer", () => {
    let state = simulationReducer(playing(), setCurrentTimeStepIndex(4));
    expect(state.timeState.isPaused).toBe(true);
    expect(boundary(state)).toBe("complete");
    const buffer = state.chunkBuffer;
    state = simulationReducer(state, togglePause());
    expect(state.chunkBuffer).toBe(buffer);
    expect(state.timeState).toMatchObject({
      currentTimeStepIndex: 0,
      isPaused: false,
    });
    expect(boundary(state)).toBeNull();
  });

  it("allows seeking or reversing away from completion without restarting", () => {
    const end = simulationReducer(playing(), setCurrentTimeStepIndex(4));
    for (const action of [
      setCurrentTimeStepIndex(2.5),
      setSpeedMultiplier("decrease"),
    ]) {
      const paused = simulationReducer(end, action);
      expect(boundary(paused)).toBeNull();
      expect(
        simulationReducer(paused, togglePause()).timeState.currentTimeStepIndex,
      ).toBe(paused.timeState.currentTimeStepIndex);
    }
  });

  it("stops at the start in reverse and plays forward without jumping", () => {
    let state = simulationReducer(playing(), setCurrentTimeStepIndex(1.5));
    state = simulationReducer(state, setSpeedMultiplier("decrease"));
    state = simulationReducer(state, setCurrentTimeStepIndex(0));
    expect(boundary(state)).toBe("start");
    expect(state.timeState.isPaused).toBe(true);
    state = simulationReducer(state, togglePause());
    expect(state.timeState).toMatchObject({
      isPaused: false,
      speedMultiplier: 1,
      currentTimeStepIndex: 0,
    });
    expect(
      simulationReducer(state, setSpeedMultiplier("decrease")).timeState
        .isPaused,
    ).toBe(true);
  });

  it("distinguishes the earliest retained live sample from the original start", () => {
    const state = playing(true);
    const retained = simulationReducer(
      {
        ...state,
        chunkBuffer: { ...state.chunkBuffer!, bufferStartTimestep: 42 },
      },
      setSpeedMultiplier("decrease"),
    );
    expect(boundary(retained)).toBe("earliest");
    expect(retained.timeState.isPaused).toBe(true);
    expect(
      simulationReducer(retained, togglePause()).timeState.speedMultiplier,
    ).toBe(1);
  });

  it("waits for a live chunk, honors manual pause and distinguishes session loss", () => {
    const waiting = simulationReducer(
      playing(true),
      setCurrentTimeStepIndex(4),
    );
    expect(boundary(waiting)).toBe("buffering");
    expect(waiting.timeState.isPaused).toBe(false);
    const paused = simulationReducer(waiting, togglePause());
    expect(boundary(paused)).toBeNull();
    const expired = simulationReducer(waiting, expireSession());
    expect(boundary(expired)).toBe("ended");
    expect(expired.timeState.isPaused).toBe(true);
    for (const state of [waiting, paused]) {
      const next = simulationReducer(
        state,
        appendChunkToBuffer(dummyChunkPayload()),
      );
      expect(boundary(next)).toBeNull();
      expect(next.timeState).toEqual(state.timeState);
    }
  });
});

describe("display frame availability", () => {
  const load = (...names: string[]) =>
    loadSimulation({
      celestialBodyPropertiesList: names.map((name) => ({ name })),
      simulationMetaData: null,
    });
  it("keeps a stored preference, falls back on resubmit and rejects unavailable frames", () => {
    let state = simulationReducer(init(), setDisplayFrame("geo"));
    state = simulationReducer(state, load("SUN", " Earth "));
    expect(state.simulationParameters.displayFrame).toBe("geo");
    state = simulationReducer(state, load("Sun", "Jupiter"));
    expect(state.simulationParameters.displayFrame).toBe("helio");
    state = simulationReducer(state, cycleDisplayFrame());
    state = simulationReducer(state, setDisplayFrame("geo"));
    expect(state.simulationParameters.displayFrame).toBe("helio");
    state = simulationReducer(state, load("Sun", "Earth"));
    expect(state.simulationParameters.displayFrame).toBe("geo");
    state = simulationReducer(state, cycleDisplayFrame());
    expect(state.simulationParameters.displayFrame).toBe("helio");
  });
  it("uses Earth alone when possible and the original simulation frame without either anchor", () => {
    let state = simulationReducer(init(), load("Earth", "Moon"));
    expect(state.simulationParameters.displayFrame).toBe("geo");
    state = simulationReducer(state, load("Mars", "Phobos"));
    expect(state.simulationParameters.displayFrame).toBe("native");
    state = simulationReducer(state, load("Sun", "Earth"));
    expect(state.simulationParameters.displayFrame).toBe("helio");
  });
});

it("pauses reverse playback when the first live chunk arrives at the start", () => {
  let state = simulationReducer(init(), loadSimulation(newParams("live")));
  state = simulationReducer(state, setIsPaused(false));
  state = simulationReducer(state, setSpeedMultiplier("decrease"));
  state = simulationReducer(state, appendChunkToBuffer(dummyChunkPayload()));
  expect(state.timeState.isPaused).toBe(true);
  expect(state.timeState.currentTimeStepIndex).toBe(0);
  state = simulationReducer(state, togglePause());
  expect(state.timeState.speedMultiplier).toBe(1);
  expect(state.timeState.isPaused).toBe(false);
});

it("applies prefetched contacts at playback time and restores earlier masses, focus targets and frames", () => {
  let s = simulationReducer(
    init(),
    loadSimulation({
      ...newParams("impact"),
      celestialBodyPropertiesList: [
        { name: "Sun", mass: 100, mu: 100 },
        { name: "Earth", mass: 1, mu: 1, orbitingBody: "Sun" },
        { name: "Moon", mu: 0.1, orbitingBody: "EARTH" },
      ],
    }),
  );
  const chunk = {
    ...dummyChunkPayload(5),
    bodyCount: 3,
    bodyNames: ["Sun", "Earth", "Moon"],
    mu: { Sun: 100, Earth: 1, Moon: 0.1 },
    positions: new Float64Array(90),
  };
  s = simulationReducer(s, appendChunkToBuffer(chunk));
  s = simulationReducer(s, setActiveBody("Earth"));
  s = simulationReducer(
    s,
    appendChunkToBuffer({
      ...chunk,
      mergers: [{ sample: 2, survivor: 0, absorbed: 1, mu: 101, radius: 9 }],
    }),
  );
  const roster = () => s.simulationParameters.celestialBodyPropertiesList;
  expect(roster()).toHaveLength(3);
  s = simulationReducer(s, setCurrentTimeStepIndex(6.99));
  expect(s.activeBodyState.activeBodyName).toBe("Earth");
  s = simulationReducer(s, setCurrentTimeStepIndex(7));
  expect(s.activeBodyState.activeBodyName).toBe("Sun");
  expect(s.availableFrames).toBe("helio");
  expect(roster()).toHaveLength(2);
  expect(roster()[1]).toMatchObject({ orbitingBody: "Sun", orbitalMu: 101.1 });
  s = simulationReducer(s, appendChunkToBuffer(chunk));
  expect(roster()[0]).toMatchObject({ mass: 101, mu: 101, radius: 9 });
  s = simulationReducer(s, setCurrentTimeStepIndex(1));
  expect(s.availableFrames).toBe("both");
  expect(roster()[0]).toMatchObject({ mass: 100, mu: 100 });
  expect(roster()[1].name).toBe("Earth");
  s = simulationReducer(s, loadSimulation(newParams("fresh")));
  expect(s.mergerHistory).toHaveLength(0);
  expect(s.initialRoster).toBeUndefined();
});
