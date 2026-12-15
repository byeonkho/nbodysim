"use client";

import { useEffect, useRef } from "react";
import { useSelector, useStore } from "react-redux";
import { Vector3 } from "three";
import { DRIFT_READOUT_COPY } from "@/app/constants/driftTooltipCopy";
import { hasReferenceDate } from "@/app/constants/referenceDates";
import { hasReference } from "@/app/constants/referenceBodies";
import type { RootState } from "@/app/store/Store";
import {
  readExactReferenceInto,
  readReferencePositionInto,
} from "@/app/store/referencePosition";
import { driftMetrics } from "@/app/utils/driftMetrics";
import { toTitleCase } from "@/app/utils/helpers";
import { InfoTooltip } from "./InfoTooltip";

const planetarySystems = new Set([
  "MARS",
  "JUPITER",
  "SATURN",
  "URANUS",
  "NEPTUNE",
  "PLUTO",
]);

// Both layouts compare the last saved snapshot to the exact reference instant.
// The rendered marker may be between snapshots and is never a measurement.
export function SnapshotDifference({ body }: { body: string }) {
  const store = useStore<RootState>();
  const supported = hasReference(body);
  const kmRef = useRef<HTMLSpanElement>(null);
  const angleRef = useRef<HTMLSpanElement>(null);
  const empty = useSelector(
    (state: RootState) => state.groundTruth.anchorsByBody[body]?.length === 0,
  );

  useEffect(() => {
    if (!supported || empty) return;
    const truth = new Vector3();
    const simulated = new Vector3();
    const tick = () => {
      if (!kmRef.current || !angleRef.current) return;
      const { simulation, groundTruth } = store.getState();
      const buffer = simulation.chunkBuffer;
      const index = Math.floor(simulation.timeState.currentTimeStepIndex);
      if (
        buffer &&
        index >= 0 &&
        index < buffer.totalTimesteps &&
        !hasReferenceDate(buffer.timestamps[index])
      ) {
        kmRef.current.textContent = "Outside reference dates";
        angleRef.current.textContent = "—";
        return;
      }
      if (
        !buffer ||
        index < 0 ||
        index >= buffer.totalTimesteps ||
        !readExactReferenceInto(
          truth,
          groundTruth.anchorsByBody[body],
          (buffer.referenceEpochs ?? buffer.timestamps)[index],
        ) ||
        !readReferencePositionInto(
          simulated,
          buffer,
          index,
          body,
          simulation.simulationParameters.celestialBodyPropertiesList,
        )
      ) {
        kmRef.current.textContent = groundTruth.unavailableByBody[body]
          ? "Toggle Drift to retry"
          : "Waiting for reference…";
        angleRef.current.textContent = "—";
        return;
      }
      const { km, angleDeg } = driftMetrics(simulated, truth);
      kmRef.current.textContent =
        km >= 1e6
          ? `${(km / 1e6).toFixed(2)}M km`
          : `${Math.round(km).toLocaleString("en-US")} km`;
      angleRef.current.textContent =
        angleDeg === null ? "—" : `${angleDeg.toFixed(2)}°`;
    };
    tick();
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [store, body, supported, empty]);

  return (
    <section data-tour="difference" className="mt-3 border-t border-dashed border-white/[0.09] pt-2.5">
      <div className="inline-flex items-center gap-1 text-[10px] uppercase tracking-widest text-dim">
        Snapshot difference
        <InfoTooltip label="What is snapshot difference?">
          {DRIFT_READOUT_COPY}
        </InfoTooltip>
      </div>
      {!supported || empty ? (
        <p className="mt-1 text-xs text-dim">
          {supported
            ? "No reference data for this time."
            : `No reference data for ${toTitleCase(body)}. Choose a planet or Pluto to compare positions.`}
        </p>
      ) : (
        <>
          <p className="text-[11px] text-dim">
            {planetarySystems.has(body)
              ? "Planetary system · last saved snapshot"
              : "Last saved snapshot"}
          </p>
          <div className="flex justify-between gap-3 py-1 text-xs text-dim">
            <span>Off by</span>
            <span className="tabular font-mono text-accent" ref={kmRef} />
          </div>
          <div className="flex justify-between gap-3 py-1 text-xs text-dim">
            <span>Angle off</span>
            <span className="tabular font-mono text-hi" ref={angleRef} />
          </div>
        </>
      )}
    </section>
  );
}
