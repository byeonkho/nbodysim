import type { Middleware } from "@reduxjs/toolkit";
import {
  appendChunkToBuffer,
  loadSimulation,
  selectBufferStartTimestep,
  selectChunkBuffer,
  selectCurrentTimeStepIndex,
  setCurrentTimeStepIndex,
} from "@/app/store/slices/SimulationSlice";
import {
  addDetectedEvents,
  resetNotableEvents,
} from "@/app/store/slices/NotableEventsSlice";
import {
  invalidateSimSeekTargets,
  MAX_EVENTS,
  pushSimEvents,
} from "@/app/store/slices/EventLogSlice";
import type { DetectedEvent } from "@/app/utils/eventScanner";
import { NotableEventStreamScanner } from "@/app/utils/notableEventStreamScanner";

export function createNotableEventsMiddleware(): Middleware {
  return (storeApi) => {
    const scanner = new NotableEventStreamScanner();
    let pending: DetectedEvent[] = [];
    let cursor = 0;

    const narrateEligibleEvents = (): void => {
      if (cursor === pending.length) return;
      const state = storeApi.getState();
      const playhead =
        selectCurrentTimeStepIndex(state) + selectBufferStartTimestep(state);
      if (pending[cursor].timeIndex > playhead) return;

      // Upper bound includes ties and fractional event times. A seek only
      // materializes the tail that will survive the log cap.
      const first = cursor;
      let end = pending.length;
      while (cursor < end) {
        const mid = Math.floor((cursor + end) / 2);
        if (pending[mid].timeIndex <= playhead) cursor = mid + 1;
        else end = mid;
      }
      const keepFrom = Math.max(first, cursor - MAX_EVENTS);
      storeApi.dispatch(
        pushSimEvents({
          events: pending.slice(keepFrom, cursor),
          skipped: keepFrom - first,
          ts: Date.now(),
        }),
      );
    };

    return (next) => (action) => {
      const result = next(action);

      if (resetNotableEvents.match(action)) {
        pending = [];
        cursor = 0;
      }

      if (addDetectedEvents.match(action)) {
        // Confirmation can arrive behind the playhead, even after a rewind.
        // Only merge the unconsumed suffix, once per chunk.
        const { events, bufferStartTimestep } = action.payload;
        pending = pending
          .slice(cursor)
          .concat(events)
          .filter((event) => event.timeIndex >= bufferStartTimestep)
          .sort((a, b) => a.timeIndex - b.timeIndex);
        cursor = 0;
        narrateEligibleEvents();
      }

      if (loadSimulation.match(action)) {
        scanner.reset();
        storeApi.dispatch(resetNotableEvents());
        storeApi.dispatch(invalidateSimSeekTargets());
        return result;
      }

      if (appendChunkToBuffer.match(action)) {
        const state = storeApi.getState();
        const buffer = selectChunkBuffer(state);
        if (buffer === null) return result;
        const bufferStartTimestep = selectBufferStartTimestep(state);
        const payloadStartGlobal =
          buffer.bufferStartTimestep +
          buffer.totalTimesteps -
          action.payload.timestepCount;
        scanner.pruneBefore(bufferStartTimestep);
        let events: DetectedEvent[] = [];
        try {
          events = scanner.consume(action.payload, payloadStartGlobal);
        } catch (error) {
          console.warn("[events] skipped an unsafe append boundary", error);
        }
        storeApi.dispatch(addDetectedEvents({ events, bufferStartTimestep }));
        return result;
      }

      if (setCurrentTimeStepIndex.match(action)) {
        narrateEligibleEvents();
      }

      return result;
    };
  };
}
