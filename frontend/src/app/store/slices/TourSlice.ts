import { readPreference, writePreference } from "@/app/utils/preferences";
import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { RootState } from "@/app/store/Store";
import type { TourStepId } from "@/app/constants/tourSteps";

const TOUR_SEEN_STORAGE_KEY = "spacesim.tourSeen";

export function readTourSeen(): boolean {
  return readPreference(TOUR_SEEN_STORAGE_KEY) === "1";
}

interface TourState {
  step: TourStepId | null;
}

const initialState: TourState = { step: null };

const tourSlice = createSlice({
  name: "tour",
  initialState,
  reducers: {
    startTour: (state) => {
      state.step = "welcome";
    },
    showStep: (state, action: PayloadAction<TourStepId>) => {
      if (state.step) state.step = action.payload;
    },
    closeTour: (state) => {
      state.step = null;
    },
  },
});

export const { startTour, showStep } = tourSlice.actions;

// Both skipping and completing the guided run count as a visit.
export function finishTour() {
  writePreference(TOUR_SEEN_STORAGE_KEY, "1");
  return tourSlice.actions.closeTour();
}

export const selectTourStep = (s: RootState) => s.tour.step;

export default tourSlice.reducer;
