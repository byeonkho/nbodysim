"use client";

import { modelBody } from "@/app/constants/GravityScenarios";
import { useEffect, useMemo, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";
import type { AppDispatch } from "@/app/store/Store";
import {
  type CelestialBodyProperties,
  setActiveBody,
  setIsBodyActive,
  selectActiveBodyName,
  selectIsBodyActive,
  selectCelestialBodyPropertiesList,
} from "@/app/store/slices/SimulationSlice";
import {
  BODY_ORDER,
  BODY_DISPLAY,
  bodyGradient,
  toBodyKey,
  type BodyKey,
} from "@/app/constants/BodyVisuals";
import { MOBILE_INSPECT_TOUR_TARGET } from "@/app/constants/mobileTourSteps";

// Distance-from-sun rank for every known body, for the canonical rail order.
const ORDER_INDEX = new Map<BodyKey, number>(BODY_ORDER.map((k, i) => [k, i]));

// A persistent, full-width strip of lit-sphere icons at the top of the mobile
// chrome: tap a body to inspect it without chasing a moving planet. Pure
// presentation, it dispatches selection but holds no state of its own.
export function MobilePlanetRail() {
  const dispatch = useDispatch<AppDispatch>();
  const bodies = useSelector(selectCelestialBodyPropertiesList);
  const activeName = useSelector(selectActiveBodyName);
  const isBodyActive = useSelector(selectIsBodyActive);

  // Bodies present in this sim, mapped to a known visual key plus their wire
  // name, sorted by canonical distance-from-sun order. Recomputed only when the
  // body list reference changes (the selector returns a stable ref per sim).
  const items = useMemo(() => {
    return bodies
      .map((b: CelestialBodyProperties) => {
        if (!b.name) return null;
        const key = toBodyKey(b.name);
        const model = modelBody(b.name);
        if (!key && !model) return null;
        return {
          name: b.name,
          label: key ? BODY_DISPLAY[key] : b.name,
          background: key ? bodyGradient(key) : model!.color,
          order: key ? ORDER_INDEX.get(key)! : 0,
        };
      })
      .filter((item) => item !== null)
      .sort((a, b) => a.order - b.order);
  }, [bodies]);

  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rail.current;
    if (!el || !isBodyActive) return;
    const observer = new ResizeObserver(() => {
      el.querySelector('[aria-pressed="true"]')?.scrollIntoView({
        inline: "nearest",
        block: "nearest",
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeName, isBodyActive]);

  if (items.length === 0) return null;

  const activeUpper = isBodyActive
    ? (activeName?.trim().toUpperCase() ?? "")
    : "";

  const onTap = (name: string) => {
    if (name.trim().toUpperCase() === activeUpper) {
      dispatch(setIsBodyActive(false)); // toggle the active body off
    } else {
      dispatch(setActiveBody(name));
    }
  };

  return (
    <nav
      aria-label="Pick a body to inspect"
      data-tour={MOBILE_INSPECT_TOUR_TARGET}
      className="mobile-rail pointer-events-auto fixed inset-x-0 top-0 z-20"
      style={{
        background: "rgba(14,16,24,0.55)",
        backdropFilter: "blur(22px) saturate(150%)",
        WebkitBackdropFilter: "blur(22px) saturate(150%)",
        borderBottom: "1px solid rgba(255,255,255,0.08)",
      }}
    >
      <div
        ref={rail}
        className="flex h-full items-center gap-1 overflow-x-auto px-2"
        style={{ justifyContent: "safe center" }}
      >
        {items.map(({ name, label, background }) => {
          const isActive = name.trim().toUpperCase() === activeUpper;
          return (
            <button
              key={name}
              type="button"
              aria-label={label}
              aria-pressed={isActive}
              onClick={() => onTap(name)}
              className="flex h-11 flex-none items-center gap-2 rounded-xl border border-transparent px-2 text-xs text-text transition-colors aria-pressed:border-accent/40 aria-pressed:bg-accent/15 aria-pressed:text-hi"
            >
              <span
                aria-hidden
                className="size-5 rounded-full ring-1 ring-white/15"
                style={{ background }}
              />
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
