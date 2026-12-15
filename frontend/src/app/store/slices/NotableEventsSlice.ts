import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { RootState } from "@/app/store/Store";
import type { DetectedEvent } from "@/app/utils/eventScanner";

// Stable global coordinates for scrubber markers. Narration advances separately
// so crossing an event does not invalidate every marker.
export interface SimEvent extends DetectedEvent {
  id: number;
}

interface NotableEventsState {
  detectedEvents: SimEvent[]; // sorted ascending by timeIndex
  nextId: number;
}

const initialState: NotableEventsState = {
  detectedEvents: [],
  nextId: 1,
};

export const notableEventsSlice = createSlice({
  name: "notableEvents",
  initialState,
  reducers: {
    addDetectedEvents: (
      state,
      action: PayloadAction<{
        events: DetectedEvent[];
        bufferStartTimestep: number;
      }>,
    ) => {
      const { events, bufferStartTimestep } = action.payload;
      for (const e of events) {
        state.detectedEvents.push({
          ...e,
          id: state.nextId,
        });
        state.nextId += 1;
      }
      // Drop anything that has slid out of the live window.
      state.detectedEvents = state.detectedEvents.filter(
        (e) => e.timeIndex >= bufferStartTimestep,
      );
      state.detectedEvents.sort((a, b) => a.timeIndex - b.timeIndex);
    },
    resetNotableEvents: (state) => {
      state.detectedEvents = [];
      state.nextId = 1;
    },
  },
});

export const { addDetectedEvents, resetNotableEvents } =
  notableEventsSlice.actions;

export const selectDetectedEvents = (state: RootState): SimEvent[] =>
  state.notableEvents.detectedEvents;

export default notableEventsSlice.reducer;
