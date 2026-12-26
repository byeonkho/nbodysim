"use client";

import React, { useEffect, useRef } from "react";
import { Radar, X } from "lucide-react";
import { Drawer } from "vaul";
import { useDispatch, useSelector, useStore } from "react-redux";
import * as THREE from "three";
import { CollisionReadout } from "@/app/components/chrome/CollisionReadout";
import { bodyReadout } from "@/app/utils/bodyReadout";
import type { AppDispatch, RootState } from "@/app/store/Store";
import {
  type Vector3Simple,
  setIsBodyActive,
  selectActiveBodyName,
  selectIsBodyActive,
  selectCelestialBodyPropertiesList,
  selectDisplayFrame,
} from "@/app/store/slices/SimulationSlice";
import {
  readBodyStateInto,
  readDeltaERelativeAt,
} from "@/app/store/chunkBuffer";
import {
  calculateDistance,
  calculateMagnitude,
  formatToKM,
  subtractInto,
  toTitleCase,
} from "@/app/utils/helpers";
import { computeOrbitalElements } from "@/app/utils/orbitalElements";
import { formatEnergyDrift } from "@/app/utils/formatEnergyDrift";
import { selectOverlayEnabled } from "@/app/store/slices/GroundTruthSlice";
import { SnapshotDifference } from "../SnapshotDifference";
import { InfoTooltip } from "../InfoTooltip";
import { RESIDUAL_CONCEPT_COPY } from "@/app/constants/residualTooltipCopy";
import { setSystemMapOpen } from "@/app/store/slices/UISlice";
import { MOBILE_DOCK_CLEARANCE } from "@/app/constants/mobileLayout";

const REFRESH_HZ_MS = 200;
const AU_METRES = 1.495978707e11;
const RAD_TO_DEG = 180 / Math.PI;

// Local presentational formatters: trimmed copies of BodyCard's unexported
// locals (BodyCard.tsx:531-547) so the desktop card stays untouched. The lone
// "—" is the allowed no-data placeholder.
function formatSemiMajorAxis(metres: number): string {
  if (!Number.isFinite(metres)) return "—";
  if (metres < 0) return "hyperbolic";
  const au = metres / AU_METRES;
  if (Math.abs(au) >= 0.01) return `${au.toFixed(4)} AU`;
  return `${Math.round(metres / 1000).toLocaleString("en-US")} km`;
}

function formatDegrees(deg: number): string {
  if (!Number.isFinite(deg)) return "—";
  return `${deg.toFixed(2)}°`;
}

export function MobileBodySheet({
  sheetRef,
}: {
  sheetRef: React.Ref<HTMLDivElement>;
}) {
  const dispatch = useDispatch<AppDispatch>();
  const store = useStore<RootState>();
  const isBodyActive = useSelector(selectIsBodyActive);
  const activeName = useSelector(selectActiveBodyName);
  const propsList = useSelector(selectCelestialBodyPropertiesList);
  const displayFrame = useSelector(selectDisplayFrame);
  const drift = useSelector(selectOverlayEnabled);

  const upperName = activeName?.trim().toUpperCase() ?? "";
  const {
    activeProps,
    orbitingNameUpper,
    stateVectorRefNameUpper,
    orbitalMu,
    guidance,
  } = bodyReadout(propsList, upperName, displayFrame);

  const rangeRef = useRef<HTMLSpanElement>(null);
  const speedRef = useRef<HTMLSpanElement>(null);
  const aRef = useRef<HTMLSpanElement>(null);
  const eRef = useRef<HTMLSpanElement>(null);
  const iRef = useRef<HTMLSpanElement>(null);
  const energyRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!isBodyActive || !upperName || !activeProps) return;

    // Scratch vectors hoisted out of tick: one allocation per effect run,
    // reused every 200 ms. Matches the hot-path convention in BodyCard.
    const bodyPos = new THREE.Vector3();
    const bodyVel = new THREE.Vector3();
    const stateRefPos = new THREE.Vector3();
    const stateRefVel = new THREE.Vector3();
    const orbPos = new THREE.Vector3();
    const orbVel = new THREE.Vector3();
    const velScratch: Vector3Simple = { x: 0, y: 0, z: 0 };

    const findIdx = (
      buffer: { bodyNameToIndex: ReadonlyMap<string, number> },
      nameUpper: string,
    ): number => {
      for (const [bn, i] of buffer.bodyNameToIndex.entries()) {
        if (bn.toUpperCase() === nameUpper) return i;
      }
      return -1;
    };

    const dash = (r: React.RefObject<HTMLSpanElement | null>) => {
      if (r.current) r.current.textContent = "—";
    };

    const tick = () => {
      const state = store.getState();
      const buffer = state.simulation.chunkBuffer;
      const idx = state.simulation.timeState.currentTimeStepIndex;
      if (!buffer || idx >= buffer.totalTimesteps) return;

      const bodyIdx = findIdx(buffer, upperName);
      if (bodyIdx < 0) return;
      readBodyStateInto(bodyPos, bodyVel, buffer, idx, bodyIdx);

      // Range + speed against the state-vector reference body.
      const refIdx =
        stateVectorRefNameUpper && stateVectorRefNameUpper !== upperName
          ? findIdx(buffer, stateVectorRefNameUpper)
          : -1;
      if (refIdx >= 0) {
        readBodyStateInto(stateRefPos, stateRefVel, buffer, idx, refIdx);
        if (rangeRef.current) {
          rangeRef.current.textContent = calculateDistance(
            { x: bodyPos.x, y: bodyPos.y, z: bodyPos.z },
            { x: stateRefPos.x, y: stateRefPos.y, z: stateRefPos.z },
            "AU",
          );
        }
        subtractInto(
          velScratch,
          { x: bodyVel.x, y: bodyVel.y, z: bodyVel.z },
          { x: stateRefVel.x, y: stateRefVel.y, z: stateRefVel.z },
        );
        if (speedRef.current)
          speedRef.current.textContent = formatToKM(
            calculateMagnitude(velScratch),
          );
      } else {
        dash(rangeRef);
        dash(speedRef);
      }

      // Keplerian a / e / i against the orbiting body.
      const orbIdx = orbitingNameUpper
        ? findIdx(buffer, orbitingNameUpper)
        : -1;
      if (orbIdx >= 0 && orbitalMu && orbitalMu > 0) {
        readBodyStateInto(orbPos, orbVel, buffer, idx, orbIdx);
        const elements = computeOrbitalElements(
          { x: bodyPos.x, y: bodyPos.y, z: bodyPos.z },
          { x: bodyVel.x, y: bodyVel.y, z: bodyVel.z },
          { x: orbPos.x, y: orbPos.y, z: orbPos.z },
          { x: orbVel.x, y: orbVel.y, z: orbVel.z },
          orbitalMu,
        );
        if (elements) {
          if (aRef.current)
            aRef.current.textContent = formatSemiMajorAxis(
              elements.semiMajorAxis,
            );
          if (eRef.current)
            eRef.current.textContent = elements.eccentricity.toFixed(4);
          if (iRef.current)
            iRef.current.textContent = formatDegrees(
              elements.inclination * RAD_TO_DEG,
            );
        } else {
          dash(aRef);
          dash(eRef);
          dash(iRef);
        }
      } else {
        dash(aRef);
        dash(eRef);
        dash(iRef);
      }

      if (energyRef.current)
        energyRef.current.textContent = formatEnergyDrift(
          readDeltaERelativeAt(buffer, idx),
        );
    };

    tick();
    const id = window.setInterval(tick, REFRESH_HZ_MS);
    return () => window.clearInterval(id);
  }, [
    store,
    isBodyActive,
    upperName,
    activeProps,
    orbitingNameUpper,
    orbitalMu,
    stateVectorRefNameUpper,
  ]);

  return (
    <Drawer.Root
      open={isBodyActive}
      modal={false}
      onOpenChange={(o) => {
        if (!o) dispatch(setIsBodyActive(false));
      }}
    >
      <Drawer.Portal>
        <Drawer.Content
          ref={sheetRef}
          style={{ bottom: MOBILE_DOCK_CLEARANCE }}
          aria-describedby={undefined}
          className="glass-dock pointer-events-auto mobile-details fixed z-30 flex flex-col overflow-hidden text-text"
        >
          <Drawer.Handle className="my-2 shrink-0" />
          <div className="flex shrink-0 items-center justify-between">
            <Drawer.Title className="text-hi text-lg font-medium">
              {activeName}
            </Drawer.Title>
            <button
              type="button"
              aria-label="Open system map"
              className="ml-auto mr-2 -my-2 flex min-h-11 items-center gap-1.5 px-2 text-xs font-medium text-accent"
              onClick={() => dispatch(setSystemMapOpen(true))}
            >
              <Radar size={16} aria-hidden /> Map
            </button>
            <Drawer.Close
              aria-label="Close body details"
              className="text-dim hover:text-hi -my-2 -mr-2 grid size-11 place-items-center"
            >
              <X size={18} aria-hidden />
            </Drawer.Close>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain">
            <CollisionReadout body={activeProps} />
            {guidance && <p className="mt-2 text-sm text-dim">{guidance}</p>}
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
              {stateVectorRefNameUpper && (
                <>
                  <dt className="text-dim">
                    Range to {toTitleCase(stateVectorRefNameUpper)}
                  </dt>
                  <dd className="text-hi">
                    <span ref={rangeRef} className="tabular font-mono" />
                  </dd>
                  <dt className="text-dim">Speed</dt>
                  <dd className="text-hi">
                    <span ref={speedRef} className="tabular font-mono" />
                  </dd>
                </>
              )}
              {(orbitalMu ?? 0) > 0 && (
                <>
                  <dt className="text-dim">Orbit size</dt>
                  <dd className="text-hi">
                    <span ref={aRef} className="tabular font-mono" />
                  </dd>
                  <dt className="text-dim">Roundness</dt>
                  <dd className="text-hi">
                    <span ref={eRef} className="tabular font-mono" />
                  </dd>
                  <dt className="text-dim">Tilt</dt>
                  <dd className="text-hi">
                    <span ref={iRef} className="tabular font-mono" />
                  </dd>
                </>
              )}
              <dt className="flex items-center gap-1 text-dim">
                System energy drift
                <InfoTooltip label="What is system energy drift?">
                  {RESIDUAL_CONCEPT_COPY}
                </InfoTooltip>
              </dt>
              <dd className="text-hi">
                <span ref={energyRef} className="tabular font-mono" />
              </dd>
            </dl>
            {drift && upperName && (
              <SnapshotDifference key={upperName} body={upperName} />
            )}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
