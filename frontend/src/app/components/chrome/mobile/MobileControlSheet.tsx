"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";
import { useDispatch, useSelector } from "react-redux";
import type { AppDispatch, RootState } from "@/app/store/Store";
import { selectSystemMapOpen, setSystemMapOpen } from "@/app/store/slices/UISlice";
import {
  cycleSimulationScale,
  cycleDisplayFrame,
  selectFrameLabel,
  selectCanCycleFrame,
  toggleShowOrbitPaths,
  toggleShowPlanetInfoOverlay,
  toggleShowTrails,
  setIsBodyActive,
  selectIsBodyActive,
  selectShowOrbitPaths,
  selectShowPlanetInfoOverlay,
  selectShowTrails,
  selectLastSimRequest,
  selectSimulationScale,
} from "@/app/store/slices/SimulationSlice";
import {
  setOverlayEnabled,
  selectOverlayEnabled,
  selectGroundTruthFetchInFlight,
} from "@/app/store/slices/GroundTruthSlice";
import { selectDetectedEvents } from "@/app/store/slices/NotableEventsSlice";
import { selectPlaybackNotice } from "../playbackControls";
import { MobileTransportBar } from "./MobileTransportBar";
import { MOBILE_BUILD_TOUR_TARGET } from "@/app/constants/mobileTourSteps";
import {
  TOGGLE_BUTTON_CLASS,
  ToggleContent,
  toggleTone,
  VIEW_TOGGLE_ICONS,
} from "@/app/components/chrome/ViewToggleIcons";

// This is a plain CSS sheet rather than a vaul drawer: the persistent
// always-open peek pattern fought vaul's snap-point math (it parked the sheet
// off-screen), so the control surface owns its own height. The sheet hugs its
// content: collapsed = chevron + transport bar; expanded adds the View section
// via an animated 0fr -> 1fr grid row (the CSS way to transition to an auto
// height), so no empty space below the last control.

// Subscribe to the UTC day so motion within a day requires no date formatting.
function PlaybackDate() {
  const day = useSelector((state: RootState) => {
    const { chunkBuffer, timeState } = state.simulation;
    const timestamp =
      chunkBuffer?.timestamps[Math.floor(timeState.currentTimeStepIndex)];
    return timestamp == null ? null : Math.floor(timestamp / 86_400_000);
  });
  const date =
    day == null ? "" : new Date(day * 86_400_000).toISOString().slice(0, 10);
  return date ? (
    <time dateTime={date} className="tabular font-mono text-[11px] text-hi">
      {date} UTC
    </time>
  ) : null;
}

function Chip({
  icon,
  on = false,
  label,
  value,
  busy = false,
  onClick,
}: {
  icon: React.ReactNode;
  on?: boolean;
  label: string;
  value?: string;
  /** Pulses the icon while the chip's data is still loading. */
  busy?: boolean;
  onClick: () => void;
}) {
  // Borderless icon + label + indicator column, the same treatment as the
  // desktop Timeline toggles (shared pieces); only the tooltip mechanics are
  // desktop-only. A value chip (value provided) is a selector with no "off"
  // state, so it stays neutral and captions its current value; an on/off chip
  // lights accent only when active.
  const hasValue = value !== undefined;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={hasValue ? undefined : on}
      aria-label={hasValue ? `${label}: ${value}` : undefined}
      className={`${TOGGLE_BUTTON_CLASS} ${toggleTone(hasValue, on)}`}
    >
      <ToggleContent
        icon={icon}
        label={label}
        on={on}
        value={value}
        busy={busy}
      />
    </button>
  );
}

export function MobileControlSheet({
  dockRef,
  buildRef,
  buildFabHidden,
  onBuildClick,
}: {
  dockRef: React.Ref<HTMLElement>;
  buildRef: React.Ref<HTMLButtonElement>;
  /** Hide the build button while another bottom sheet is up. */
  buildFabHidden: boolean;
  onBuildClick: () => void;
}) {
  const dispatch = useDispatch<AppDispatch>();
  const notice = useSelector(selectPlaybackNotice);
  const hasEvents = useSelector(
    (state: RootState) => selectDetectedEvents(state).length > 0,
  );
  const frameLabel = useSelector(selectFrameLabel);
  const canCycle = useSelector(selectCanCycleFrame);
  const [expanded, setExpanded] = useState(false);
  const isBodyActive = useSelector(selectIsBodyActive);
  const mapOpen = useSelector(selectSystemMapOpen);
  const inspecting = isBodyActive || mapOpen;

  // Mutual exclusivity with the body detail sheet: both surfaces are
  // bottom-docked translucent glass, so stacking them reads as text soup.
  // Selecting a body (planet rail or a tap on the scene) collapses the
  // controls; expanding the controls dismisses the body sheet (below).
  // Guarded set-state-in-render per the repo's set-state-in-effect lint rule.
  const [wasInspecting, setWasInspecting] = useState(inspecting);
  if (wasInspecting !== inspecting) {
    setWasInspecting(inspecting);
    if (inspecting) setExpanded(false);
  }

  const toggleExpanded = () => {
    const next = !expanded;
    if (next && isBodyActive) dispatch(setIsBodyActive(false));
    if (next && mapOpen) dispatch(setSystemMapOpen(false));
    setExpanded(next);
  };

  const showOrbits = useSelector(selectShowOrbitPaths);
  const showLabels = useSelector(selectShowPlanetInfoOverlay);
  const showTrails = useSelector(selectShowTrails);
  const scenario = useSelector(selectLastSimRequest)?.scenarioId;
  const scale = useSelector(selectSimulationScale);
  const drift = useSelector(selectOverlayEnabled);
  // Flips rarely (per ground-truth fetch), so a plain subscription is fine.
  const driftBusy = useSelector(selectGroundTruthFetchInFlight);

  // Mirror the desktop Timeline label: "Realistic" renders as "Real",
  // everything else (currently "Log") renders as "Stylized".
  const scaleLabel = scale?.name === "Realistic" ? "Real" : "Stylized";

  // Portals to document.body so the sheet sits at the same stacking level as
  // the vaul body sheet (z-40 control over z-30 body). Mobile chrome only ever
  // renders client-side (gated behind useIsMobile), so document is defined; the
  // guard is defensive in case that gating ever changes.
  if (typeof document === "undefined") return null;

  return createPortal(
    <section
      ref={dockRef}
      aria-label="Playback and view controls"
      className="mobile-dock glass-dock pointer-events-auto fixed inset-x-0 bottom-0 z-40 flex flex-col text-text"
    >
      {/* Build a simulation: floats just above the sheet's top edge, anchored
          to the sheet itself so it rides along as the sheet grows and shrinks
          (including mid-animation). Stays in the one-handed thumb zone. */}
      {!buildFabHidden && (
        <button
          type="button"
          ref={buildRef}
          aria-label="Build simulation"
          data-tour={MOBILE_BUILD_TOUR_TARGET}
          onClick={onBuildClick}
          className="absolute grid h-14 w-14 place-items-center rounded-full border border-white/[0.08] text-accent transition-colors hover:text-hi"
          style={{
            top: -70, // 56px button + a 14px gap above the sheet
            right: "calc(1rem + var(--safe-right))",
            background: "rgba(20,22,30,0.62)",
            backdropFilter: "blur(22px) saturate(150%)",
            WebkitBackdropFilter: "blur(22px) saturate(150%)",
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,0.05), 0 8px 24px rgba(0,0,0,0.4)",
          }}
        >
          {/* Solar-system glyph: sun + two tilted nested orbits + two planets. */}
          <svg
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <ellipse
              cx="12"
              cy="12"
              rx="10.4"
              ry="5.2"
              transform="rotate(-25 12 12)"
            />
            <ellipse
              cx="12"
              cy="12"
              rx="6.2"
              ry="3"
              transform="rotate(-25 12 12)"
            />
            <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
            <circle
              cx="21.43"
              cy="7.61"
              r="1.6"
              fill="currentColor"
              stroke="none"
            />
            <circle
              cx="6.38"
              cy="14.62"
              r="1.3"
              fill="currentColor"
              stroke="none"
            />
          </svg>
        </button>
      )}
      <div className="mobile-dock-toggle relative flex items-center justify-between px-4 text-xs">
        <span role="status" className="text-hi">
          {notice ??
            (hasEvents ? <span className="eyebrow">Events</span> : null)}
        </span>
        <PlaybackDate />
        <button
          type="button"
          aria-label={expanded ? "Collapse controls" : "Expand controls"}
          aria-expanded={expanded}
          onClick={toggleExpanded}
          className="absolute inset-0 flex w-full items-center justify-center"
        >
          {/* A chevron, not a drag grab-handle: this sheet toggles on tap. Points
            up to expand when collapsed, flips down to collapse when open. */}
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            className={`text-white/40 transition-transform duration-300 ${
              expanded ? "rotate-180" : ""
            }`}
          >
            <path d="M6 15l6-6 6 6" />
          </svg>
        </button>
      </div>

      <div className="shrink-0">
        <MobileTransportBar />
      </div>

      {/* Expanded controls. The 0fr -> 1fr grid row is what animates the
          sheet between its collapsed peek and a content-hugging expanded
          height; the inner row clips during the transition. inert when
          collapsed keeps the hidden controls out of the tab order and the
          accessibility tree. */}
      <div
        className="grid transition-[grid-template-rows] duration-300 ease-out"
        style={{ gridTemplateRows: expanded ? "1fr" : "0fr" }}
      >
        <div inert={!expanded} className="min-h-0 overflow-hidden">
          {/* Cap so a short landscape viewport scrolls instead of pushing the
              transport bar off-screen. */}
          <div
            className="mobile-view-options space-y-4 overflow-y-auto px-4 pb-2"
            style={{ maxHeight: "55dvh" }}
          >
            {/* View controls only: body selection lives in the planet rail at
                the top of the screen, and with a single section an eyebrow
                heading would just cost a row. One equal-share row; on/off
                toggles lead, the Scale mode toggle closes the row. */}
            <div className="flex gap-0.5">
              <Chip
                icon={VIEW_TOGGLE_ICONS.trails}
                label="Trails"
                on={showTrails}
                onClick={() => dispatch(toggleShowTrails())}
              />
              <Chip
                icon={VIEW_TOGGLE_ICONS.orbits}
                label="Orbits"
                on={showOrbits}
                onClick={() => dispatch(toggleShowOrbitPaths())}
              />
              <Chip
                icon={VIEW_TOGGLE_ICONS.labels}
                label="Labels"
                on={showLabels}
                onClick={() => dispatch(toggleShowPlanetInfoOverlay())}
              />
              {!scenario && (
                <Chip
                  icon={VIEW_TOGGLE_ICONS.drift}
                  label="Drift"
                  on={drift}
                  busy={drift && driftBusy}
                  onClick={() => dispatch(setOverlayEnabled(!drift))}
                />
              )}
              <Chip
                icon={VIEW_TOGGLE_ICONS.scale}
                label="Scale"
                value={scaleLabel}
                onClick={() => dispatch(cycleSimulationScale())}
              />
            </div>
            <button
              type="button"
              disabled={!canCycle}
              aria-label={`Cycle display frame (currently ${frameLabel})`}
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg bg-white/[0.04] px-3 text-xs"
              onClick={() => dispatch(cycleDisplayFrame())}
            >
              <span className="text-dim">Display frame</span>
              <span className={canCycle ? "text-accent" : "text-hi"}>
                {frameLabel}
                {canCycle ? " ⇄" : " · fixed"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>,
    document.body,
  );
}
