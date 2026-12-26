import { useEffect, useMemo } from "react";
import { useSelector } from "react-redux";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Line,
  LineBasicMaterial,
  Vector3,
} from "three";
import type { RootState } from "@/app/store/Store";
import {
  selectChunkBuffer,
  selectLastSimRequest,
  selectSimulationScale,
} from "@/app/store/slices/SimulationSlice";
import { readBodyPositionInto } from "@/app/store/chunkBuffer";
import { writeBodyWorldPositionToArrayWithPreset } from "@/app/utils/coordinates";

// A single two-body ellipse cannot describe a multistar encounter. Trace
// the available simulation samples once per chunk, including after eviction.
export function ModelOrbitPath({
  bodyName,
  color,
}: {
  bodyName: string;
  color: [number, number, number];
}) {
  const buffer = useSelector(selectChunkBuffer);
  const chunks = useSelector(
    (state: RootState) => state.simulation.chunksAppended,
  );
  const history = useSelector(
    (state: RootState) => state.simulation.mergerHistory,
  );
  const { preset } = useSelector(selectSimulationScale);
  // Nearly coincident paths in the Trojan system compound the line opacity.
  const trojans = useSelector(selectLastSimRequest)?.scenarioId === "trojans";
  const line = useMemo(() => {
    if (!buffer || !chunks || buffer.totalTimesteps < 2) return null;
    const index = buffer.bodyNames.findIndex(
      (name) => name.toUpperCase() === bodyName.toUpperCase(),
    );
    if (index < 0) return null;
    const end = history.find((event) => event.absorbed === bodyName);
    const length = end
      ? end.timeIndex - buffer.bufferStartTimestep + 1
      : buffer.totalTimesteps;
    if (length < 2) return null;
    const count = Math.min(4096, length);
    const positions = new Float32Array(count * 3);
    const point = new Vector3();
    for (let i = 0; i < count; i++) {
      const sample = Math.round((i * (length - 1)) / (count - 1));
      readBodyPositionInto(point, buffer, sample, index);
      writeBodyWorldPositionToArrayWithPreset(positions, i * 3, point, preset);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(positions, 3));
    const material = new LineBasicMaterial({
      color: new Color(...color),
      transparent: true,
      opacity: trojans ? 0.09 : 0.32,
      depthWrite: false,
    });
    return new Line(geometry, material);
  }, [buffer, chunks, bodyName, preset, color, trojans, history]);
  useEffect(
    () => () => {
      line?.geometry.dispose();
      line?.material.dispose();
    },
    [line],
  );
  return line ? <primitive object={line} raycast={() => null} /> : null;
}
