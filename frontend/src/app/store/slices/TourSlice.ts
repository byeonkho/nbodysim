import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { RootState } from "@/app/store/Store";
import type { TourStepId } from "@/app/constants/tourSteps";

const TOUR_SEEN_STORAGE_KEY = "spacesim.tourSeen";

export function readTourSeen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(TOUR_SEEN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeTourSeen(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TOUR_SEEN_STORAGE_KEY, "1");
  } catch {
    // private mode / storage disabled — non-fatal
  }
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
  writeTourSeen();
  return tourSlice.actions.closeTour();
}

export const selectTourStep = (s: RootState) => s.tour.step;

export default tourSlice.reducer;
