import { describe, expect, it } from "vitest";
import type { DetectedEvent } from "@/app/utils/eventScanner";
import reducer, {
  addDetectedEvents,
  resetNotableEvents,
} from "./NotableEventsSlice";

function detected(timeIndex: number): DetectedEvent {
  return {
    type: "perihelion",
    timeIndex,
    bodies: ["P"],
    severity: "info",
    magnitude: 1,
    message: `e${timeIndex}`,
  };
}

describe("NotableEventsSlice", () => {
  it("adds events, assigns ids and sorts", () => {
    let state = reducer(
      undefined,
      addDetectedEvents({
        events: [detected(30), detected(10)],
        bufferStartTimestep: 0,
      }),
    );
    expect(state.detectedEvents.map((event) => event.timeIndex)).toEqual([
      10, 30,
    ]);
    expect(new Set(state.detectedEvents.map((event) => event.id)).size).toBe(2);

    state = reducer(
      state,
      addDetectedEvents({
        events: [detected(20)],
        bufferStartTimestep: 0,
      }),
    );
    expect(state.detectedEvents.map((event) => event.timeIndex)).toEqual([
      10, 20, 30,
    ]);
  });

  it("drops events evicted out of the live window", () => {
    let state = reducer(
      undefined,
      addDetectedEvents({
        events: [detected(5), detected(50)],
        bufferStartTimestep: 0,
      }),
    );
    state = reducer(
      state,
      addDetectedEvents({ events: [], bufferStartTimestep: 40 }),
    );
    expect(state.detectedEvents.map((event) => event.timeIndex)).toEqual([50]);
  });

  it("resets events and ids", () => {
    let state = reducer(
      undefined,
      addDetectedEvents({
        events: [detected(5)],
        bufferStartTimestep: 0,
      }),
    );
    state = reducer(state, resetNotableEvents());
    expect(state.detectedEvents).toEqual([]);
    expect(state.nextId).toBe(1);
  });
});
