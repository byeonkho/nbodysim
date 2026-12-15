"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { selectIsBodyActive } from "@/app/store/slices/SimulationSlice";
import type { SceneBounds } from "@/app/utils/labelLayout";
import { MobileControlSheet } from "./MobileControlSheet";
import { MobileBodySheet } from "./MobileBodySheet";
import { MobileSimSetupSheet } from "./MobileSimSetupSheet";
import { MobileTourOverlay } from "./MobileTourOverlay";
import { MobilePlanetRail } from "./MobilePlanetRail";

export function MobileChrome({
  onBounds,
}: {
  onBounds: (bounds: SceneBounds) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLElement>(null);
  const buildRef = useRef<HTMLButtonElement>(null);
  const [details, setDetails] = useState<HTMLDivElement | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const isBodyActive = useSelector(selectIsBodyActive);
  // The build FAB rides the control sheet's top edge (rendered by the sheet so
  // it tracks the sheet's height). Hide it while another bottom sheet is up
  // (body detail or the build sheet itself).
  const showFab = !setupOpen && !isBodyActive;

  // Measure only on layout changes. offsetTop/Left ignore the drawer's
  // entrance animation, so the focus target is stable throughout the slide.
  useLayoutEffect(() => {
    const el = stage.current;
    const dock = dockRef.current;
    const build = buildRef.current;
    if (!el || !dock) return;
    const measure = () => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      const bounds: SceneBounds = {
        left,
        top,
        right,
        bottom: Math.min(bottom, dock.getBoundingClientRect().top),
        buildButton: build?.getBoundingClientRect(),
      };
      if (details && isBodyActive) {
        if (details.offsetLeft > left) bounds.right = details.offsetLeft;
        else bounds.bottom = Math.min(bounds.bottom, details.offsetTop);
      }
      onBounds(bounds);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(dock);
    if (build) observer.observe(build);
    if (details) observer.observe(details);
    measure();
    return () => observer.disconnect();
  }, [details, isBodyActive, onBounds, showFab]);

  return (
    <>
      <div ref={stage} aria-hidden className="mobile-stage" />
      <MobilePlanetRail />

      <MobileControlSheet
        dockRef={dockRef}
        buildRef={buildRef}
        buildFabHidden={!showFab}
        onBuildClick={() => setSetupOpen(true)}
      />
      <MobileBodySheet sheetRef={setDetails} />
      <MobileSimSetupSheet open={setupOpen} onOpenChange={setSetupOpen} />
      <MobileTourOverlay buildSheetOpen={setupOpen} />
    </>
  );
}
