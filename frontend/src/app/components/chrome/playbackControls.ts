import type { RootState } from "@/app/store/Store";
import { selectPlaybackBoundary } from "@/app/store/slices/SimulationSlice";

const notices = {
  complete: "Playback complete",
  buffering: "Buffering…",
  start: "Start reached",
  earliest: "Earliest sample",
  ended: "Live session ended",
};

export function selectPlaybackNotice(state: RootState) {
  const edge = selectPlaybackBoundary(state);
  return edge ? notices[edge] : null;
}

export function selectTransportAction(state: RootState) {
  if (!state.simulation.timeState.isPaused) return "Pause";
  switch (selectPlaybackBoundary(state)) {
    case "complete":
    case "ended":
      return "Replay";
    case "start":
    case "earliest":
      return "Play forward";
    default:
      return "Play";
  }
}
