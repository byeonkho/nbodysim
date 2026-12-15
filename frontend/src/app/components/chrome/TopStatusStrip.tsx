"use client";

import { useEffect, useRef, useState } from "react";
import { useDispatch, useSelector, useStore } from "react-redux";
import {
  selectCurrentTimeStepIndex,
  selectCurrentTimeStepIsoString,
  selectLastSimRequest,
  selectTotalTimeSteps,
} from "@/app/store/slices/SimulationSlice";
import {
  formatJD,
  isoToDateOrNull,
  julianDate,
} from "@/app/utils/dateMath";
import { FpsValue } from "@/app/components/chrome/FpsValue";
import { SimSetupButton } from "@/app/components/chrome/SimSetupButton";
import { ConfigurationChip } from "@/app/components/chrome/ConfigurationChip";
import { InfoTooltip } from "@/app/components/chrome/InfoTooltip";
import { AboutPopover } from "@/app/components/chrome/AboutPopover";
import { readDeltaERelativeAt } from "@/app/store/chunkBuffer";
import { formatDeltaE } from "@/app/utils/helpers";
import { RESIDUAL_CONCEPT_COPY } from "@/app/constants/residualTooltipCopy";
import {
  BUFFER_COPY,
  FPS_COPY,
  JD_COPY,
  UTC_COPY,
} from "@/app/constants/glossaryTooltipCopy";
import type { AppDispatch, RootState } from "@/app/store/Store";
import { startTour } from "@/app/store/slices/TourSlice";

// Top glass strip — the SimSetup CTA leads, followed by the
// Configuration chip (collapsed Frame / Integrator / Δt / Bodies
// summary that opens the same drawer). UTC + JD come from the active
// timestep key; BUFFER from the buffered-vs-played delta; FPS from a
// self-contained RAF loop.

function StatusCell({
  label,
  value,
  valueClass,
  tooltip,
}: {
  label: string;
  value: string;
  valueClass?: string;
  tooltip?: React.ReactNode;
}) {
  return (
    <div className="flex h-full items-baseline gap-1.5 border-r border-white/[0.06] px-2 2xl:px-3.5">
      <span className="eyebrow self-center">{label}</span>
      <span
        className={`tabular self-center font-mono text-[11px] ${valueClass ?? "text-hi"}`}
      >
        {value}
      </span>
      {tooltip && (
        <span className="self-center">
          <InfoTooltip label={`What is ${label}?`} placement="below">
            {tooltip}
          </InfoTooltip>
        </span>
      )}
    </div>
  );
}

function StatusCellWith({
  label,
  children,
  tooltip,
}: {
  label: string;
  children: React.ReactNode;
  tooltip?: React.ReactNode;
}) {
  return (
    <div className="flex h-full items-baseline gap-1.5 border-r border-white/[0.06] px-2 2xl:px-3.5">
      <span className="eyebrow self-center">{label}</span>
      <span className="tabular text-hi self-center font-mono text-[11px]">
        {children}
      </span>
      {tooltip && (
        <span className="self-center">
          <InfoTooltip label={`What is ${label}?`} placement="below">
            {tooltip}
          </InfoTooltip>
        </span>
      )}
    </div>
  );
}

function formatUtc(iso: string): string {
  if (!iso) return "—";
  const [date, time = ""] = iso.split("T");
  return `${date} ${time}`.trim();
}

interface TopStatusStripProps {
  onSimSetupClick: () => void;
  simSetupActive: boolean;
}

export function TopStatusStrip({
  onSimSetupClick,
  simSetupActive,
}: TopStatusStripProps) {
  const utcKey = useSelector(selectCurrentTimeStepIsoString);
  const lastReq = useSelector(selectLastSimRequest);
  const total = useSelector(selectTotalTimeSteps);
  const idx = useSelector(selectCurrentTimeStepIndex);

  const utcDate = isoToDateOrNull(utcKey);
  const jdStr = utcDate ? formatJD(julianDate(utcDate)) : "—";

  const buffered = Math.max(0, total - 1 - Math.floor(idx));
  const bufferedStr = buffered.toLocaleString("en-US");

  // ΔE/|E₀| cell — ref-based 5 Hz polling, not useSelector-per-frame.
  // The other strip cells re-render every frame via useSelector on the
  // current timestep; deliberately skipping that pattern here keeps a new
  // per-frame React subscription off the strip for a glanceable readout.
  const store = useStore<RootState>();
  const dispatch = useDispatch<AppDispatch>();
  const deltaERef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const tick = () => {
      const state = store.getState();
      const buffer = state.simulation.chunkBuffer;
      if (!buffer || !deltaERef.current) return;
      // currentTimeStepIndex is buffer-relative — the slice decrements
      // it on eviction (SimulationSlice.appendChunkToBuffer shifts the
      // play head left by `shifted`). No need to subtract bufferStartTimestep.
      const playIdx = state.simulation.timeState.currentTimeStepIndex;
      deltaERef.current.textContent = formatDeltaE(
        readDeltaERelativeAt(buffer, playIdx),
      );
    };
    const id = window.setInterval(tick, 200);
    tick();
    return () => window.clearInterval(id);
  }, [store]);

  // Pulse the Sim setup CTA only until the user has run their first sim.
  // lastRequest is the canonical "have they configured + Run yet?" signal —
  // set on submit, persisted across chunk fetches, never re-cleared.
  const showPulse = lastReq === null;

  // About popover — local open state, no Redux (self-contained chrome).
  const [aboutOpen, setAboutOpen] = useState(false);
  const aboutBtnRef = useRef<HTMLButtonElement>(null);

  return (
    <div
      className="glass pointer-events-auto absolute top-[18px] right-6 left-6 flex h-[46px] items-stretch overflow-hidden p-0"
      style={{ borderRadius: 12 }}
    >
      <SimSetupButton
        active={simSetupActive}
        showPulse={showPulse}
        onClick={onSimSetupClick}
      />

      <ConfigurationChip onClick={onSimSetupClick} />

      <StatusCell label="UTC" value={formatUtc(utcKey)} tooltip={UTC_COPY} />
      <StatusCell label="JD" value={jdStr} tooltip={JD_COPY} />

      <div className="flex-1" />

      <div className="flex h-full items-baseline gap-1.5 border-r border-white/[0.06] px-2 2xl:px-3.5">
        <span className="eyebrow self-center">System ΔE/|E₀|</span>
        <span
          ref={deltaERef}
          className="tabular text-hi self-center font-mono text-[11px] whitespace-nowrap"
        >
          —
        </span>
        <span className="self-center">
          <InfoTooltip label="What is system energy drift?" placement="below">
            {RESIDUAL_CONCEPT_COPY}
          </InfoTooltip>
        </span>
      </div>

      <StatusCell label="Buffer" value={bufferedStr} tooltip={BUFFER_COPY} />
      <StatusCellWith label="FPS" tooltip={FPS_COPY}>
        <FpsValue className="text-success" />
      </StatusCellWith>

      <button
        type="button"
        aria-label="Replay the intro tour"
        onClick={() => {
          const s = store.getState();
          // Treat a running sim, or the brief awaitingRun load window, as
          // "live" so replay skips the funnel and resumes at phase 2. Without
          // the awaitingRun guard, replaying between Run and the first chunk
          // would reset to phase 1 and strand the tour over a live scene.
          const hasSim =
            s.simulation.chunkBuffer != null ||
            s.tour.status === "awaitingRun";
          dispatch(startTour(hasSim ? { atPhase2: true } : undefined));
        }}
        className="text-dim hover:text-hi flex h-full items-center px-2 2xl:px-3.5 transition-colors"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
          <path d="M12 17h.01" />
        </svg>
      </button>

      <button
        ref={aboutBtnRef}
        type="button"
        aria-label="About nbodysim"
        aria-haspopup="dialog"
        aria-expanded={aboutOpen}
        onClick={() => setAboutOpen((v) => !v)}
        className={`flex h-full items-center border-l border-white/[0.06] px-2 2xl:px-3.5 transition-colors ${
          aboutOpen ? "text-accent bg-accent/[0.14]" : "text-dim hover:text-hi"
        }`}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 16v-4M12 8h.01" />
        </svg>
      </button>

      <AboutPopover
        open={aboutOpen}
        anchorRef={aboutBtnRef}
        onClose={() => setAboutOpen(false)}
      />
    </div>
  );
}
