"use client";

import * as Popover from "@radix-ui/react-popover";
import type { RootState } from "@/app/store/Store";
import { getTimestampAsIsoString } from "@/app/store/chunkBuffer";
import { memo, useEffect, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import {
  selectDetectedEvents,
  type SimEvent,
} from "@/app/store/slices/NotableEventsSlice";
import {
  selectActiveBodyName,
  selectIsBodyActive,
  selectBufferStartTimestep,
  selectTotalTimeSteps,
  setCurrentTimeStepIndex,
} from "@/app/store/slices/SimulationSlice";
import { setEventPickerOpen } from "@/app/store/slices/UISlice";
import { layoutMarkers } from "@/app/utils/markerLayout";

// Shared marker overlay for the desktop and mobile scrubbers. Absolutely fills
// its parent track; positions are a fraction of the measured track width.
// Single events seek immediately. Groups let the user choose a specific event.
export const ScrubberMarkers = memo(function ScrubberMarkers({
  mobile = false,
}: {
  mobile?: boolean;
}) {
  const dispatch = useDispatch();
  const events = useSelector(selectDetectedEvents);
  const bufferStart = useSelector(selectBufferStartTimestep);
  const total = useSelector(selectTotalTimeSteps);
  const activeName = useSelector(selectActiveBodyName);
  const activeBody = useSelector(selectIsBodyActive)
    ? activeName?.toUpperCase()
    : null;

  const pressedMarker = useRef<HTMLButtonElement | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      setWidth(entries[0].contentRect.width);
    });
    ro.observe(el);
    setWidth(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, []);

  const target = mobile ? 44 : 30;
  const clusters = layoutMarkers(
    events,
    bufferStart,
    total,
    width,
    target,
    target,
  );

  const seekTo = (timeIndex: number) => {
    const local = timeIndex - bufferStart;
    if (local < 0 || local > total - 1) return;
    dispatch(setCurrentTimeStepIndex(local));
  };

  return (
    <div
      ref={wrapRef}
      className="pointer-events-none absolute inset-0"
      aria-hidden={clusters.length === 0}
    >
      {clusters.map((c) => {
        const first = c.events[0];
        const count = c.events.length;
        const warning = c.events.some((e) => e.severity === "warn");
        const accent =
          !activeBody ||
          c.events.some((e) =>
            e.bodies.some((b) => b.toUpperCase() === activeBody),
          );
        const label =
          count === 1 ? first.message : `${count} events. ${first.message}`;
        const marker = (
          <button
            type="button"
            onPointerDown={(event) => {
              pressedMarker.current = event.currentTarget;
              event.stopPropagation();
            }}
            onPointerCancel={() => {
              pressedMarker.current = null;
            }}
            onClickCapture={(event) => {
              // WebKit may retarget a touch click to a nearby button after
              // the track received pointerdown. Preserve keyboard activation.
              if (
                event.detail &&
                pressedMarker.current !== event.currentTarget
              ) {
                event.preventDefault();
                event.stopPropagation();
              }
              pressedMarker.current = null;
            }}
            onClick={count === 1 ? () => seekTo(first.timeIndex) : undefined}
            title={label}
            aria-label={label}
            className="pointer-events-auto absolute grid -translate-x-1/2 place-items-center rounded-md hover:bg-white/10"
            style={{
              left: `${c.leftPct}%`,
              width: Math.min(target, width),
              top: mobile ? -12 : -10,
              height: mobile ? 26 : 21,
            }}
          >
            <span
              className={[
                "grid place-items-center rounded-full tabular font-mono text-[10px] font-semibold leading-none",
                count > 1 ? "h-4 min-w-5 border px-1" : "size-2",
                count === 1
                  ? warning
                    ? "bg-amber"
                    : "bg-accent"
                  : warning
                    ? "border-amber/50 bg-amber/15 text-amber"
                    : "border-accent/50 bg-accent/15 text-accent",
                accent ? "" : "opacity-60",
              ].join(" ")}
            >
              {count > 1 && count}
            </span>
          </button>
        );
        if (count === 1) return <span key={first.id}>{marker}</span>;
        return (
          <Popover.Root key={first.id}>
            <Popover.Trigger asChild>{marker}</Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                aria-label="Choose an event"
                side="top"
                sideOffset={6}
                collisionPadding={14}
                onPointerDown={(event) => event.stopPropagation()}
                className="pointer-events-auto z-50 flex max-h-[min(44dvh,var(--radix-popover-content-available-height))] w-[min(20rem,85vw)] flex-col rounded-xl border border-white/15 bg-space p-2 text-text shadow-xl"
              >
                <div className="flex items-center justify-between px-2 text-xs text-dim">
                  <span>Jump to one of {count} events</span>
                  <Popover.Close className="min-h-9 text-accent">
                    Close
                  </Popover.Close>
                </div>
                <EventChoices
                  events={c.events}
                  start={bufferStart}
                  seek={seekTo}
                />
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        );
      })}
    </div>
  );
});

// Only mounted for the open cluster. The buffer can move while it is open,
// so derive dates and seek offsets from the current retained window.
function EventChoices({
  events,
  start,
  seek,
}: {
  events: SimEvent[];
  start: number;
  seek: (index: number) => void;
}) {
  const dispatch = useDispatch();
  // Resume the lesson even if a moving buffer removes the open group.
  useEffect(() => {
    dispatch(setEventPickerOpen(true));
    return () => {
      dispatch(setEventPickerOpen(false));
    };
  }, [dispatch]);
  const buffer = useSelector(
    (state: RootState) => state.simulation.chunkBuffer,
  );
  return (
    <div className="overflow-y-auto overscroll-contain">
      {events.map((event) => {
        const date = buffer
          ? getTimestampAsIsoString(buffer, event.timeIndex - start)
          : "";
        return (
          <Popover.Close key={event.id} asChild>
            <button
              type="button"
              onClick={() => seek(event.timeIndex)}
              className="block min-h-12 w-full rounded-lg p-2 text-left text-xs hover:bg-white/10 focus-visible:bg-white/10"
            >
              <span className="block text-hi">
                {event.message.replace(/ on \d{4}-\d{2}-\d{2}$/, "")}
              </span>
              <time
                className="tabular font-mono text-[11px] text-dim"
                dateTime={date}
              >
                Snapshot {date.slice(0, 16).replace("T", " ")} UTC
              </time>
            </button>
          </Popover.Close>
        );
      })}
    </div>
  );
}
