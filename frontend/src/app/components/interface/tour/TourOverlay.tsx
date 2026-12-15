"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useDispatch, useSelector } from "react-redux";
import { buildTour, tourIndex, type TourStepId } from "@/app/constants/tourSteps";
import {
  finishTour,
  selectTourStep,
  showStep,
} from "@/app/store/slices/TourSlice";
import { selectOverlayEnabled } from "@/app/store/slices/GroundTruthSlice";
import {
  selectEventLogCollapsed,
  selectEventPickerOpen,
  selectInfoPanelCollapsed,
} from "@/app/store/slices/UISlice";
import {
  selectActiveBodyName,
  selectCanCycleFrame,
  selectCelestialBodyPropertiesList,
  selectHasReceivedFirstChunk,
  selectIsBodyActive,
  setActiveBody,
} from "@/app/store/slices/SimulationSlice";
import { useTourTarget } from "./useTourTarget";
import { TourTooltip } from "./TourTooltip";

const DIM = "rgba(5, 6, 16, 0.42)";
const SPOTLIGHT_SHADOW =
  `0 0 0 9999px ${DIM}, 0 0 16px 2px var(--color-accent), ` +
  `0 0 0 1px color-mix(in srgb, var(--color-accent) 70%, transparent)`;

export function TourOverlay({ onOpenSetup }: { onOpenSetup: () => void }) {
  const step = useSelector(selectTourStep);
  return step && <Walkthrough id={step} onOpenSetup={onOpenSetup} />;
}

function Walkthrough({
  id,
  onOpenSetup,
}: {
  id: TourStepId;
  onOpenSetup: () => void;
}) {
  const dispatch = useDispatch();
  const ready = useSelector(selectHasReceivedFirstChunk);
  const bodies = useSelector(selectCelestialBodyPropertiesList);
  const canCycle = useSelector(selectCanCycleFrame);
  const activeName = useSelector(selectActiveBodyName);
  const active = useSelector(selectIsBodyActive);
  const drift = useSelector(selectOverlayEnabled);
  const picking = useSelector(selectEventPickerOpen);
  const collapsed = useSelector(selectInfoPanelCollapsed);
  const logCollapsed = useSelector(selectEventLogCollapsed);
  const tooltipRef = useRef<HTMLDivElement>(null);

  const { steps, planet } = buildTour(bodies ?? [], canCycle);
  const index = tourIndex(steps, id);
  const step = steps[index];
  useEffect(() => {
    if (id !== step.id) dispatch(showStep(step.id));
  }, [dispatch, id, step.id]);
  const previous = steps[index - 1];
  const next = steps[index + 1];
  const following =
    active && activeName?.toUpperCase() === planet?.toUpperCase();
  const needsPlanet =
    planet && !following && (step.id === "body" || step.id === "drift");
  const comparing = step.id === "drift" && following && drift;
  const waiting = step.id === "timeline" && !ready;
  const target = waiting
    ? null
    : needsPlanet
      ? `body-${planet.toUpperCase()}`
      : step.target;
  const rect = useTourTarget(target);

  let copy = step.copy;
  let primary = "Next";
  if (step.id === "welcome") primary = "Take the tour";
  if (waiting) {
    copy =
      "The solar system is loading. You can wait here or go straight to Sim setup.";
    primary = "Go to setup";
  } else if (needsPlanet) {
    primary = `Follow ${planet}`;
    if (step.id === "drift")
      copy = `Select ${planet} to compare its position with the reference.`;
  } else if (comparing) {
    copy = collapsed
      ? `Expand ${planet}’s panel to see the position difference at the last saved moment.`
      : "Look for Snapshot difference on the right. It shows the distance between the simulated position and NASA JPL’s reference position at the last saved moment.";
  } else if (step.id === "setup") primary = "Open setup";

  useEffect(() => {
    if (comparing && !collapsed) {
      document
        .querySelector('[data-tour="difference"]')
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [comparing, collapsed]);

  const advance = () => {
    if (waiting) return dispatch(showStep("setup"));
    if (needsPlanet) {
      dispatch(setActiveBody(planet));
      if (step.id === "drift") return;
    }
    if (next) dispatch(showStep(next.id));
    else onOpenSetup();
  };

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    return () => previouslyFocused?.focus();
  }, []);

  useEffect(() => {
    tooltipRef.current?.focus();
  }, [step.id]);

  useEffect(() => {
    if (picking) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey
      )
        return;
      if (event.key === "Escape") dispatch(finishTour());
      else if (event.key === "ArrowLeft" && previous)
        dispatch(showStep(previous.id));
      else if (
        event.key === "ArrowRight" ||
        (event.key === "Enter" && event.target === tooltipRef.current)
      )
        advance();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (picking) return null;

  const pad = 6;
  const width = 360;
  const gap = 16;
  // A lesson below Frame can cover the log or reach the playback buttons.
  const centerFrameLesson =
    step.id === "frame" && (!logCollapsed || window.innerHeight < 600);
  const position: React.CSSProperties = !rect || centerFrameLesson
    ? { left: "50%", top: "50%", transform: "translate(-50%, -50%)" }
    : {
        left: Math.max(
          8,
          Math.min(
            rect.left + rect.width / 2 - width / 2,
            window.innerWidth - width - (step.id === "drift" ? 356 : 8),
          ),
        ),
        ...(step.placement === "above" && !needsPlanet
          ? { top: rect.top - gap, transform: "translateY(-100%)" }
          : { top: rect.bottom + gap }),
      };

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[60]">
      {rect ? (
        <div
          data-testid="tour-spotlight"
          aria-hidden="true"
          className="fixed rounded-lg"
          style={{
            left: rect.left - pad,
            top: rect.top - pad,
            width: rect.width + pad * 2,
            height: rect.height + pad * 2,
            boxShadow: SPOTLIGHT_SHADOW,
          }}
        />
      ) : (
        <div
          aria-hidden="true"
          className="pointer-events-auto fixed inset-0"
          style={{ background: DIM }}
        />
      )}
      <div className="pointer-events-auto fixed" style={{ ...position, width }}>
        <TourTooltip
          ref={tooltipRef}
          eyebrow={step.eyebrow}
          copy={copy}
          current={index + 1}
          total={steps.length}
          primary={primary}
          onPrimary={advance}
          onBack={previous ? () => dispatch(showStep(previous.id)) : undefined}
          onSkip={() => dispatch(finishTour())}
        />
      </div>
    </div>,
    document.body,
  );
}
