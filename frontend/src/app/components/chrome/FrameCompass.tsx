"use client";

import { useDispatch, useSelector } from "react-redux";
import { Radar, X } from "lucide-react";
import {
  selectSystemMapOpen,
  setSystemMapOpen,
} from "@/app/store/slices/UISlice";
import { SystemMap } from "./SystemMap";
import {
  cycleDisplayFrame,
  selectDisplayFrame,
  selectCanCycleFrame,
  selectFrameLabel,
} from "@/app/store/slices/SimulationSlice";
import { InfoTooltip } from "@/app/components/chrome/InfoTooltip";
import { FRAME_COMPASS_COPY } from "@/app/constants/glossaryTooltipCopy";

export function FrameCompass() {
  const dispatch = useDispatch();
  const frame = useSelector(selectDisplayFrame);
  const label = useSelector(selectFrameLabel);
  const canCycle = useSelector(selectCanCycleFrame);
  const open = useSelector(selectSystemMapOpen);

  const onClick = () => {
    dispatch(cycleDisplayFrame());
  };

  // Schematic glyph in the compass changes with frame so the UI hints
  // at "what's pinned at origin": ☉ for helio, ⊕ (Earth symbol) for geo.
  const centerGlyph = frame === "native" ? "·" : frame === "helio" ? "☉" : "⊕";
  const centerColor =
    frame === "native"
      ? "currentColor"
      : frame === "helio"
        ? "var(--color-amber)"
        : "var(--color-body-earth)";

  return (
    <div
      className={`glass pointer-events-auto relative flex shrink-0 flex-col ${open ? "desktop-map w-[246px] px-3 pb-3" : "w-24"}`}
    >
      <span className="absolute top-1.5 right-1.5 z-10">
        <InfoTooltip label="What is the frame?" placement="below">
          {canCycle
            ? FRAME_COMPASS_COPY
            : "Include both the Sun and Earth in your simulation to switch between their views."}
        </InfoTooltip>
      </span>
      <button
        type="button"
        data-tour="frame-compass"
        disabled={!canCycle}
        onClick={onClick}
        className={`block w-full py-2.5 transition-colors enabled:hover:bg-white/[0.04] disabled:cursor-default ${open ? "flex items-center gap-2 text-left" : "px-3 text-center"}`}
        style={{ borderRadius: 10 }}
        aria-label={`Cycle display frame (currently ${label})`}
      >
        <div className={`eyebrow ${open ? "" : "mb-1.5"}`}>FRAME</div>
        {!open && (
          <svg
            width="64"
            height="64"
            viewBox="0 0 64 64"
            className="mx-auto block"
          >
            <circle
              cx="32"
              cy="32"
              r="28"
              fill="none"
              stroke="rgba(255,255,255,0.10)"
            />
            <circle
              cx="32"
              cy="32"
              r="20"
              fill="none"
              stroke="rgba(255,255,255,0.06)"
            />
            <line
              x1="32"
              y1="6"
              x2="32"
              y2="58"
              stroke="rgba(255,255,255,0.10)"
            />
            <line
              x1="6"
              y1="32"
              x2="58"
              y2="32"
              stroke="rgba(255,255,255,0.10)"
            />
            <text
              x="32"
              y="13"
              fontSize="8"
              fill="var(--color-dim)"
              fontFamily="var(--font-mono)"
              textAnchor="middle"
            >
              +Y
            </text>
            <text
              x="58"
              y="35"
              fontSize="8"
              fill="var(--color-dim)"
              fontFamily="var(--font-mono)"
              textAnchor="middle"
            >
              +X
            </text>
            <circle cx="32" cy="32" r="4" fill={centerColor} />
            <text
              x="32"
              y="50"
              fontSize="8"
              fill={centerColor}
              fontFamily="var(--font-mono)"
              textAnchor="middle"
            >
              {centerGlyph}
            </text>
          </svg>
        )}
        <div
          className={`text-hi font-medium ${open ? "text-xs" : "mt-1 text-[10px]"}`}
        >
          {label}
          {open && canCycle && <span className="text-accent"> ⇄</span>}
        </div>
        {!canCycle && !open && (
          <div className="text-[10px] text-dim">Fixed view</div>
        )}
      </button>
      <button
        type="button"
        aria-expanded={open}
        aria-label={open ? "Close system map" : "Open system map"}
        onClick={() => dispatch(setSystemMapOpen(!open))}
        className="flex min-h-9 shrink-0 items-center justify-center gap-1.5 border-t border-white/10 text-xs font-medium text-accent hover:text-hi"
      >
        <Radar size={15} aria-hidden />
        {open ? "System map" : "Map"}
        {open && <X size={15} className="ml-auto" aria-hidden />}
      </button>
      {open && <SystemMap />}
    </div>
  );
}
