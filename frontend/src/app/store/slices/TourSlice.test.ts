import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import reducer, {
  startTour,
  showStep,
  finishTour,
  readTourSeen,
} from "./TourSlice";
import { loadSimulation, appendChunkToBuffer } from "./SimulationSlice";

describe("TourSlice", () => {
  // The repo runs Vitest in the "node" environment (no jsdom), so stub a
  // minimal window.localStorage for the seen-flag persistence path.
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => (m.has(k) ? (m.get(k) ?? null) : null),
        setItem: (k: string, v: string) => void m.set(k, String(v)),
        removeItem: (k: string) => void m.delete(k),
        clear: () => m.clear(),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("stays closed until started and always replays from welcome", () => {
    expect(reducer(undefined, showStep("timeline")).step).toBeNull();
    const active = reducer(undefined, startTour());
    expect(active.step).toBe("welcome");
    const next = reducer(active, showStep("timeline"));
    expect(next.step).toBe("timeline");
    expect(reducer(next, startTour())).toEqual(active);
    expect(readTourSeen()).toBe(false);
  });

  it.each(["welcome", "timeline", "setup"] as const)(
    "leaves %s in place during autorun",
    (step) => {
      const loading = reducer(
        { step },
        loadSimulation({
          celestialBodyPropertiesList: [],
          simulationMetaData: null,
        }),
      );
      const loaded = reducer(
        loading,
        appendChunkToBuffer({
          bodyNames: ["Earth"],
          bodyCount: 1,
          timestepCount: 1,
          positions: new Float64Array(6),
          timestamps: new Float64Array(1),
          mu: { Earth: 3.986e14 },
          deltaERelative: new Float32Array(1),
          dp853AvgStepSeconds: null,
          dp853AcceptRate: null,
        }),
      );
      expect(loading.step).toBe(step);
      expect(loaded.step).toBe(step);
      expect(readTourSeen()).toBe(false);
    },
  );

  it.each(["welcome", "frame", "setup"] as const)(
    "remembers dismissal from %s without blocking manual replay",
    (step) => {
      const closed = reducer({ step }, finishTour());
      expect(closed.step).toBeNull();
      expect(readTourSeen()).toBe(true);
      expect(reducer(closed, startTour()).step).toBe("welcome");
    },
  );

  it("still closes when storage is unavailable", () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blocked");
      },
    });
    expect(readTourSeen()).toBe(false);
    expect(reducer({ step: "setup" }, finishTour()).step).toBeNull();
  });
});
