"use client";

import { useEffect } from "react";
import { useSelector, useStore } from "react-redux";
import type { RootState } from "@/app/store/Store";
import {
  selectCelestialBodyPropertiesList,
  selectHasReceivedFirstChunk,
} from "@/app/store/slices/SimulationSlice";

declare global {
  interface Window {
    // Published only under NEXT_PUBLIC_E2E so a Playwright journey can assert
    // the scene's semantic content (how many bodies, has the first chunk
    // painted) without diffing canvas pixels. Absent in production.
    __playback?: () => {
      chunks: number;
      start: number;
      total: number;
      capacity: number;
      index: number;
      timestamp: number;
      first: number;
      last: number;
    } | null;
    __scene?: { bodyCount: number; painted: boolean };
  }
}

// e2e-only scene probe. Mounted next to <Scene /> only when NEXT_PUBLIC_E2E is
// set, so it never ships in the production render path. Not a hot path: it reads
// two rarely-changing selectors (body list length, first-chunk flag) and writes
// the summary on change, never inside the frame loop.
export function E2eSceneProbe() {
  const store = useStore<RootState>();
  useEffect(() => {
    // Snapshot only on demand. Reading during a journey never subscribes
    // this component to the per-frame playhead.
    window.__playback = () => {
      const {
        chunkBuffer: buffer,
        chunksAppended,
        timeState,
      } = store.getState().simulation;
      if (!buffer) return null;
      const index = Math.floor(timeState.currentTimeStepIndex);
      return {
        chunks: chunksAppended,
        start: buffer.bufferStartTimestep,
        total: buffer.totalTimesteps,
        capacity: buffer.capacity,
        index: buffer.bufferStartTimestep + index,
        timestamp: buffer.timestamps[index],
        first: buffer.timestamps[0],
        last: buffer.timestamps[buffer.totalTimesteps - 1],
      };
    };
    return () => {
      delete window.__playback;
    };
  }, [store]);
  const bodyCount = useSelector(
    (s: RootState) => selectCelestialBodyPropertiesList(s)?.length ?? 0,
  );
  const painted = useSelector(selectHasReceivedFirstChunk);

  useEffect(() => {
    window.__scene = { bodyCount, painted };
  }, [bodyCount, painted]);

  return null;
}
