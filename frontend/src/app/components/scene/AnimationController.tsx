"use client";

import { useFrame } from "@react-three/fiber";
import { useDispatch, useStore } from "react-redux";
import { setCurrentTimeStepIndex } from "@/app/store/slices/SimulationSlice";
import SimConstants from "@/app/constants/SimConstants";
import { AppDispatch, RootState } from "@/app/store/Store";
import { computeNextIndex } from "@/app/utils/animationStep";

const AnimationController = () => {
  const dispatch = useDispatch<AppDispatch>();
  const store = useStore<RootState>();
  // Read transport state synchronously, including automatic boundary pauses.
  // No component subscription or effect delay between a seek and the next tick.
  useFrame((_, delta) => {
    const state = store.getState();
    const { isPaused, speedMultiplier } = state.simulation.timeState;
    if (isPaused) return;
    const buffer = state.simulation.chunkBuffer;
    if (!buffer || buffer.totalTimesteps === 0) return;

    const currentIndex = state.simulation.timeState.currentTimeStepIndex;
    const nextIndex = computeNextIndex({
      currentIndex,
      delta,
      speedMultiplier,
      fps: SimConstants.FPS,
      totalTimesteps: buffer.totalTimesteps,
    });

    if (nextIndex !== currentIndex) {
      dispatch(setCurrentTimeStepIndex(nextIndex));
    }
  }, -0.4);

  return null;
};

export default AnimationController;
