import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import simulationReducer, {
  appendChunkToBuffer,
  resetCamera,
  setActiveBody,
  setIsBodyActive,
  setCurrentTimeStepIndex,
  setLastSimRequest,
  setSpeedMultiplier,
} from "@/app/store/slices/SimulationSlice";
import groundTruthReducer, {
  setOverlayEnabled,
} from "@/app/store/slices/GroundTruthSlice";
import requestReducer from "@/app/store/slices/RequestSlice";
import {
  groundTruthMiddleware,
  resetGroundTruthMiddlewareState,
} from "./groundTruthMiddleware";

// Pin the trail length so the fetch window is deterministic and the dev
// settings store never touches browser APIs in the node test env.
vi.mock("@/app/dev/devSettingsStore", () => ({
  getDevSettings: () => ({ trailLength: 1500 }),
}));

// Harness: real slices + the real middleware, network stubbed. The chunk
// payload builds a 1-body buffer with hourly keyframes so coverage windows
// are deterministic: timestamps[i] = T0 + i * HOUR_MS.
const HOUR_MS = 3_600_000;
const T0 = 1_750_000_000_000;
const N = 9_000;

function chunkPayload(n: number, startMs: number) {
  const timestamps = new Float64Array(n);
  for (let i = 0; i < n; i++) timestamps[i] = startMs + i * HOUR_MS;
  return {
    bodyNames: ["Mars"],
    bodyCount: 1,
    timestepCount: n,
    positions: new Float64Array(n * 6),
    timestamps,
    referenceEpochs: timestamps,
    mu: { Mars: 4.2828e13 },
    deltaERelative: new Float32Array(n),
    dp853AvgStepSeconds: null as number | null,
    dp853AcceptRate: null as number | null,
  };
}

const lastReq = {
  celestialBodyNames: ["Mars"],
  date: "2025-06-05T00:00:00.000Z",
  frame: "Heliocentric",
  integrator: "rk4",
  timeStepUnit: "hours",
};

function makeStore() {
  return configureStore({
    reducer: {
      simulation: simulationReducer,
      groundTruth: groundTruthReducer,
      request: requestReducer,
    },
    middleware: (getDefault) =>
      getDefault({ serializableCheck: false, immutableCheck: false }).concat(
        groundTruthMiddleware,
      ),
  });
}

// The thunk resolves over two awaits (fetch, json) plus a .finally; a
// macrotask flush settles all of it.
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("groundTruthMiddleware: playback-driven coverage", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let nowMs: number;

  beforeEach(() => {
    resetGroundTruthMiddlewareState();
    fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ tracks: [] }), // empty anchors still record coverage
    }));
    vi.stubGlobal("fetch", fetchMock);
    nowMs = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
  });

  afterEach(() => {
    resetGroundTruthMiddlewareState();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Builds the standard scene: buffer present, overlay on, Mars focused at
  // playback index `idx`. The setActiveBody dispatch fires the initial
  // immediate fetch, which we settle before returning.
  async function setupCoveredAt(
    store: ReturnType<typeof makeStore>,
    idx: number,
  ) {
    store.dispatch(setLastSimRequest(lastReq));
    store.dispatch(appendChunkToBuffer(chunkPayload(N, T0)));
    store.dispatch(setCurrentTimeStepIndex(idx));
    store.dispatch(setOverlayEnabled(true));
    store.dispatch(setActiveBody("Mars"));
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
    else await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }

  it("skips unsupported bodies on selection, chunk arrival and playback", async () => {
    const store = makeStore();
    store.dispatch(setLastSimRequest(lastReq));
    store.dispatch(appendChunkToBuffer(chunkPayload(N, T0)));
    store.dispatch(setOverlayEnabled(true));
    for (const name of ["Sun", "Moon", "Charon", "Ceres", "Bennu"]) {
      store.dispatch(setActiveBody(name));
      store.dispatch(setCurrentTimeStepIndex(5000));
      await flush();
    }
    store.dispatch(appendChunkToBuffer(chunkPayload(2, T0 + N * HOUR_MS)));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.getState().groundTruth.trueTrack).toBeNull();
    store.dispatch(setActiveBody("Pluto"));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refreshes the final paused seek after an in-flight request and throttle", async () => {
    const store = makeStore();
    await setupCoveredAt(store, 0);
    expect(store.getState().simulation.timeState.isPaused).toBe(true);
    vi.useFakeTimers();
    store.dispatch(setCurrentTimeStepIndex(4500));
    store.dispatch(setCurrentTimeStepIndex(0));
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    nowMs += 3001;
    await vi.advanceTimersByTimeAsync(3001);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(store.getState().groundTruth.coveredByBody.MARS.fromMs).toBe(T0);
  });

  it("cancels a pending paused refresh on a new launch", async () => {
    const store = makeStore();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await setupCoveredAt(store, 0);
    store.dispatch(setCurrentTimeStepIndex(4500));
    store.dispatch(setCurrentTimeStepIndex(0));
    await vi.advanceTimersByTimeAsync(1);
    store.dispatch(setLastSimRequest(lastReq));
    nowMs += 3001;
    await vi.advanceTimersByTimeAsync(3001);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refetches after rewinding outside the reference window", async () => {
    const store = makeStore();
    await setupCoveredAt(store, 7000);
    store.dispatch(setCurrentTimeStepIndex(0));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.getState().groundTruth.coveredByBody.MARS.fromMs).toBe(T0);
  });

  it("clips exact samples at both boundaries and stops requesting outside", async () => {
    const store = makeStore();
    const first = Date.parse("1989-12-27T23:59:03.817Z");
    const last = Date.parse("2150-01-21T23:58:50.815Z");
    const data = chunkPayload(4, first);
    data.timestamps = Float64Array.of(first - 1, first, last, last + 1);
    data.referenceEpochs = Float64Array.of(-100, -99, 200, 201);
    store.dispatch(setLastSimRequest(lastReq));
    store.dispatch(appendChunkToBuffer(data));
    store.dispatch(setOverlayEnabled(true));
    store.dispatch(setActiveBody("Mars"));
    expect(fetchMock).not.toHaveBeenCalled();
    store.dispatch(setCurrentTimeStepIndex(1));
    await flush();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).referenceEpochs).toEqual(
      [-99, 200],
    );
    nowMs += 4000;
    store.dispatch(setCurrentTimeStepIndex(3));
    store.dispatch(setCurrentTimeStepIndex(2));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a single supported snapshot in a live window", async () => {
    const store = makeStore();
    store.dispatch(setLastSimRequest(lastReq));
    store.dispatch(
      appendChunkToBuffer(chunkPayload(5, Date.parse("2150-01-21T23:30Z"))),
    );
    store.dispatch(setOverlayEnabled(true));
    store.dispatch(setActiveBody("Mars"));
    await flush();
    expect(
      JSON.parse(fetchMock.mock.calls[0][1].body).referenceEpochs,
    ).toHaveLength(1);
  });

  it.each([true, false])(
    "respects rate limits during paused 16x playback, appends and focus changes (readable header %s)",
    async (readable) => {
      const store = makeStore();
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 429,
          headers: readable ? { "Retry-After": "17" } : undefined,
        }),
      );
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await setupCoveredAt(store, 0);
      for (let n = 0; n < 4; n++)
        store.dispatch(setSpeedMultiplier("increase"));
      store.dispatch(appendChunkToBuffer(chunkPayload(2, T0 + N * HOUR_MS)));
      store.dispatch(setActiveBody("Earth"));
      store.dispatch(setOverlayEnabled(false));
      store.dispatch(setOverlayEnabled(true));
      const justBefore = (readable ? 17_000 : 60_000) - 1;
      nowMs += justBefore;
      await vi.advanceTimersByTimeAsync(justBefore);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      nowMs++;
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(JSON.parse(fetchMock.mock.calls[1][1].body).body).toBe("EARTH");
    },
  );

  it("keeps a rate limit even when a newer request owns the same body", async () => {
    const store = makeStore();
    let respond!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        respond = resolve;
      }),
    );
    await setupCoveredAt(store, 0);
    store.dispatch(setOverlayEnabled(false));
    store.dispatch(setOverlayEnabled(true));
    await flush();
    respond(
      new Response(null, { status: 429, headers: { "Retry-After": "60" } }),
    );
    await flush();
    expect(store.getState().request.errorMessage).toBeFalsy();
    store.dispatch(setCurrentTimeStepIndex(4500));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps an HTTP date cooldown across a new simulation", async () => {
    const store = makeStore();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 503,
        headers: { "Retry-After": new Date(nowMs + 60000).toUTCString() },
      }),
    );
    await setupCoveredAt(store, 0);
    store.dispatch(setLastSimRequest(lastReq));
    store.dispatch(setActiveBody("Earth"));
    nowMs += 59000;
    await vi.advanceTimersByTimeAsync(59000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    nowMs += 1000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("backs off transient failures and uses the most recent paused seek", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockRejectedValueOnce(new Error("offline"));
    const store = makeStore();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await setupCoveredAt(store, 0);
    store.dispatch(setCurrentTimeStepIndex(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    nowMs += 1000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    store.dispatch(setCurrentTimeStepIndex(4500));
    nowMs += 1999;
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    nowMs++;
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(store.getState().groundTruth.coveredByBody.MARS.toMs).toBe(
      T0 + 5500 * HOUR_MS,
    );
  });

  it("stops permanent failures until an explicit retry", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400 });
    const store = makeStore();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await setupCoveredAt(store, 0);
    nowMs += 60000;
    store.dispatch(setCurrentTimeStepIndex(5));
    store.dispatch(appendChunkToBuffer(chunkPayload(2, T0 + N * HOUR_MS)));
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    store.dispatch(setOverlayEnabled(false));
    store.dispatch(setOverlayEnabled(true));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refetches when playback outruns coverage (the clip-freeze fix)", async () => {
    const store = makeStore();
    await setupCoveredAt(store, 0);

    store.dispatch(setCurrentTimeStepIndex(4_500));
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    // New coverage extends ahead of the new head (tracked under the active body).
    const { coveredByBody } = store.getState().groundTruth;
    expect(coveredByBody["MARS"].toMs).toBe(
      T0 + Math.min(N - 1, 4_500 + 1_000) * HOUR_MS,
    );
  });

  it.each([1, -1])(
    "covers successive exact windows at 16x in direction %i",
    async (direction) => {
      const store = makeStore();
      const start = direction > 0 ? 0 : N - 1;
      await setupCoveredAt(store, start);
      const change = direction > 0 ? "increase" : "decrease";
      for (let n = 0; n < (direction > 0 ? 4 : 5); n++) {
        store.dispatch(setSpeedMultiplier(change));
      }
      await flush();
      for (let tick = 1; tick <= 30; tick++) {
        nowMs += 250;
        const idx = start + direction * tick * 240;
        const coverage = store.getState().groundTruth.coveredByBody.MARS;
        expect(coverage.fromMs).toBeLessThanOrEqual(T0 + idx * HOUR_MS);
        expect(coverage.toMs).toBeGreaterThanOrEqual(T0 + idx * HOUR_MS);
        store.dispatch(setCurrentTimeStepIndex(idx));
        await flush();
      }
      expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(11);
      for (const [, req] of fetchMock.mock.calls)
        expect(JSON.parse(req.body).referenceEpochs.length).toBeLessThanOrEqual(
          2000,
        );
    },
  );

  it("rate-limits playback-driven attempts to one per 3 seconds at normal speed", async () => {
    const store = makeStore();
    await setupCoveredAt(store, 0);

    store.dispatch(setCurrentTimeStepIndex(4_500));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // At the coverage edge but inside the throttle window.
    store.dispatch(setCurrentTimeStepIndex(5_500));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Past the throttle window: fires.
    nowMs += 3_001;
    store.dispatch(setCurrentTimeStepIndex(5_500));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("stops fetching once coverage reaches the buffer end", async () => {
    const store = makeStore();
    // Focus with the head deep enough that the initial fetch already covers
    // through the final keyframe (idx + 1000 clamps at N-1).
    await setupCoveredAt(store, 8_000);

    nowMs += 10_000;
    store.dispatch(setCurrentTimeStepIndex(8_500));
    await flush();
    store.dispatch(setCurrentTimeStepIndex(8_999));
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1); // only the initial fetch
  });

  it("never fetches from index dispatches while the overlay is off", async () => {
    const store = makeStore();
    store.dispatch(setLastSimRequest(lastReq));
    store.dispatch(appendChunkToBuffer(chunkPayload(N, T0)));
    store.dispatch(setActiveBody("Mars")); // overlay off: no immediate fetch
    await flush();

    store.dispatch(setCurrentTimeStepIndex(4_500));
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it("requests subtractSun=false when the session has no Sun", async () => {
    const store = makeStore();
    await setupCoveredAt(store, 0); // lastReq bodies are ["Mars"], no Sun
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(init.body as string).subtractSun).toBe(false);
  });

  it("requests subtractSun=true when the session includes the Sun", async () => {
    const store = makeStore();
    store.dispatch(
      setLastSimRequest({ ...lastReq, celestialBodyNames: ["Sun", "Mars"] }),
    );
    store.dispatch(appendChunkToBuffer(chunkPayload(N, T0)));
    store.dispatch(setCurrentTimeStepIndex(0));
    store.dispatch(setOverlayEnabled(true));
    store.dispatch(setActiveBody("Mars"));
    await flush();
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(init.body as string).subtractSun).toBe(true);
  });

  // The loading notice reads userFetchInFlight, so it must be true only while a
  // user-initiated fetch is pending and false for the background top-ups.
  it("flags userFetchInFlight only while a user-initiated fetch is pending", async () => {
    const store = makeStore();
    store.dispatch(setLastSimRequest(lastReq));
    store.dispatch(appendChunkToBuffer(chunkPayload(N, T0)));
    store.dispatch(setCurrentTimeStepIndex(0));
    store.dispatch(setOverlayEnabled(true));
    store.dispatch(setActiveBody("Mars")); // user-initiated immediate fetch
    // The thunk's pending action fires synchronously during dispatch.
    expect(store.getState().groundTruth.userFetchInFlight).toBe(true);
    await flush();
    expect(store.getState().groundTruth.userFetchInFlight).toBe(false);
  });

  it("never flags userFetchInFlight for a background top-up refetch", async () => {
    const store = makeStore();
    await setupCoveredAt(store, 0);
    expect(store.getState().groundTruth.userFetchInFlight).toBe(false);

    store.dispatch(setCurrentTimeStepIndex(4_500)); // playback-driven background fetch
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // The chip's busy flag still toggles, but the notice flag never lifts, so
    // the notice cannot blink on these.
    expect(store.getState().groundTruth.fetchInFlight).toBe(true);
    expect(store.getState().groundTruth.userFetchInFlight).toBe(false);
    await flush();
    expect(store.getState().groundTruth.userFetchInFlight).toBe(false);
  });

  it("clears the reference line when resetting the camera from the map", async () => {
    const store = makeStore();
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        tracks: [{ name: "Mars", anchors: [{ epochMillis: T0 }, { epochMillis: T0 + 1999 * HOUR_MS }] }],
      }),
    });
    await setupCoveredAt(store, 0);
    expect(store.getState().groundTruth.trueTrack).not.toBeNull();
    store.dispatch(resetCamera());
    expect(store.getState().groundTruth.trueTrack).toBeNull();
    store.dispatch(setCurrentTimeStepIndex(4500));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ignores stale failures and stops fetching when the selection goes away", async () => {
    const store = makeStore();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    store.dispatch(setLastSimRequest(lastReq));
    store.dispatch(appendChunkToBuffer(chunkPayload(N, T0)));
    store.dispatch(setOverlayEnabled(true));
    store.dispatch(setActiveBody("Mars"));
    store.dispatch(setActiveBody("Moon"));
    await flush();
    expect(store.getState().request.errorMessage).toBeFalsy();
    store.dispatch(setActiveBody("Mars"));
    await flush();
    store.dispatch(setIsBodyActive(false));
    store.dispatch(setCurrentTimeStepIndex(4500));
    await flush();
    expect(store.getState().groundTruth.trueTrack).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("surfaces an error toast when a user-initiated fetch fails", async () => {
    const store = makeStore();
    fetchMock.mockImplementation(async () => {
      throw new Error("network down");
    });
    store.dispatch(setLastSimRequest(lastReq));
    store.dispatch(appendChunkToBuffer(chunkPayload(N, T0)));
    store.dispatch(setCurrentTimeStepIndex(0));
    store.dispatch(setOverlayEnabled(true));
    store.dispatch(setActiveBody("Mars")); // user-initiated -> failure is surfaced
    await flush();
    expect(store.getState().request.errorMessage).toMatch(
      /real-world positions/i,
    );
  });

  it("stays silent when a background refetch fails", async () => {
    const store = makeStore();
    await setupCoveredAt(store, 0); // initial user fetch succeeds
    fetchMock.mockImplementation(async () => {
      throw new Error("network down");
    });
    store.dispatch(setCurrentTimeStepIndex(4_500)); // background refetch -> fails quietly
    await flush();
    expect(store.getState().request.errorMessage).toBeNull();
  });

  // Coverage is tracked per body, so flipping to another body and back does not
  // re-pull a body whose window is still covered (a single covered-window record
  // would have forgotten the first body and refetched it).
  it("does not refetch a body whose window is still covered after visiting another", async () => {
    const store = makeStore();
    await setupCoveredAt(store, 0); // Mars fetched + covered at idx 0
    expect(fetchMock).toHaveBeenCalledTimes(1);

    store.dispatch(setActiveBody("Earth")); // different body: its own fetch
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    store.dispatch(setActiveBody("Mars")); // back to Mars, same window: still covered
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2); // no redundant refetch
  });
});
