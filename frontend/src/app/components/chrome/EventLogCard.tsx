"use client";

import { useState, type KeyboardEvent } from "react";
import { useDispatch, useSelector } from "react-redux";
import {
  type EventFilter,
  type EventSeverity,
  type LogEvent,
  MAX_EVENTS,
  selectEventFilter,
  selectFilteredEvents,
  setEventFilter,
} from "@/app/store/slices/EventLogSlice";
import {
  selectEventLogCollapsed,
  toggleEventLog,
} from "@/app/store/slices/UISlice";
import {
  selectBufferStartTimestep,
  selectTotalTimeSteps,
  setCurrentTimeStepIndex,
} from "@/app/store/slices/SimulationSlice";
import { CollapseChevron } from "@/app/components/chrome/CollapseChevron";
import { InfoTooltip } from "@/app/components/chrome/InfoTooltip";
import { EVENT_LOG_COPY } from "@/app/constants/glossaryTooltipCopy";

// USR entries flow from userActionLogger; SIM entries flow from
// notableEventsMiddleware. Filter chips reuse the chrome accent treatment.

const FILTERS: readonly EventFilter[] = ["ALL", "SIM", "USR"];

export function EventLogCard() {
  const dispatch = useDispatch();
  const filter = useSelector(selectEventFilter);
  const events: LogEvent[] = useSelector(selectFilteredEvents);
  const collapsed = useSelector(selectEventLogCollapsed);
  const count = events.length;

  return (
    <div
      className={`glass pointer-events-auto flex min-h-0 w-[316px] flex-col p-0 ${collapsed ? "" : "max-h-[40dvh]"}`}
      style={{ borderRadius: 14 }}
    >
      <div
        className={`flex shrink-0 items-center justify-between px-4 pt-3 pb-2.5 ${
          collapsed ? "" : "border-b border-white/[0.06]"
        }`}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => dispatch(toggleEventLog())}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand event log" : "Collapse event log"}
            className="flex items-center gap-2"
          >
            <CollapseChevron collapsed={collapsed} />
            <span className="text-hi text-[12px] font-semibold tracking-[-0.01em]">
              Event log
            </span>
            <span className="text-subdim tabular rounded bg-white/[0.05] px-1.5 py-px font-mono text-[10px]">
              {count}
            </span>
          </button>
          <InfoTooltip label="What is the event log?">
            {EVENT_LOG_COPY}
          </InfoTooltip>
        </div>
        {!collapsed && (
          <div className="flex gap-1">
            {FILTERS.map((t) => {
              const active = t === filter;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => dispatch(setEventFilter(t))}
                  className={[
                    "rounded-[5px] border px-2 py-[3px] font-mono text-[9px] tracking-[0.10em] transition-colors",
                    active
                      ? "bg-[rgba(164,168,255,0.10)] border-[rgba(164,168,255,0.20)] text-accent"
                      : "text-subdim border-transparent hover:bg-white/[0.04]",
                  ].join(" ")}
                >
                  {t}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {!collapsed && (
        <>
          <div className="flex-1 min-h-0 overflow-y-auto py-1.5">
            {count === 0 ? (
              <div className="flex h-full items-center justify-center px-4 py-6">
                <span className="text-subdim text-[10px] tracking-[0.05em] uppercase">
                  No events yet
                </span>
              </div>
            ) : (
              <EventRows events={events} />
            )}
          </div>
          <div className="text-subdim shrink-0 border-t border-white/[0.06] px-4 py-2 font-mono text-[10px]">
            Keeps up to {MAX_EVENTS} entries across all filters
          </div>
        </>
      )}
    </div>
  );
}

function moveBetweenEvents(event: KeyboardEvent<HTMLDivElement>) {
  const { key, target, currentTarget } = event;
  if (!(target instanceof HTMLButtonElement)) return;
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
  event.preventDefault();
  const rows = Array.from(currentTarget.querySelectorAll("button"));
  const index = rows.indexOf(target);
  if (key === "Home") rows[0]?.focus();
  else if (key === "End") rows.at(-1)?.focus();
  else rows[index + (key === "ArrowDown" ? 1 : -1)]?.focus();
}

function EventRows({ events }: { events: LogEvent[] }) {
  const bufferStart = useSelector(selectBufferStartTimestep);
  const total = useSelector(selectTotalTimeSteps);
  const [focusedId, setFocusedId] = useState<number | null>(null);

  // Keep a single tab stop as rows arrive, are filtered, or leave the buffer.
  const canSeek = (event: LogEvent) =>
    eventSeekLocalIndex(event, bufferStart, total) !== null;
  const tabStop =
    events.find((event) => event.id === focusedId && canSeek(event)) ??
    events.find(canSeek);

  return (
    <div role="group" aria-label="Event history" onKeyDown={moveBetweenEvents}>
      {events.map((event) => (
        <EventRow
          key={event.id}
          event={event}
          seekLocalIndex={eventSeekLocalIndex(event, bufferStart, total)}
          tabStop={event === tabStop}
          onFocus={setFocusedId}
        />
      ))}
    </div>
  );
}

function EventRow({
  event,
  seekLocalIndex,
  tabStop,
  onFocus,
}: {
  event: LogEvent;
  seekLocalIndex: number | null;
  tabStop: boolean;
  onFocus: (id: number) => void;
}) {
  const dispatch = useDispatch();
  const time = formatHms(event.ts);
  const dotClass = severityDotClass(event.severity);
  const messageDimmed = event.severity === "info";

  const seekable = seekLocalIndex !== null;

  const Row = seekable ? "button" : "div";

  return (
    <Row
      className={[
        "flex w-full items-baseline gap-2.5 px-4 py-[5px] text-left",
        seekable
          ? "cursor-pointer hover:bg-white/[0.04] focus-visible:bg-white/10 focus-visible:outline-offset-[-2px]"
          : "",
      ]
        .filter(Boolean)
        .join(" ")}
      type={seekable ? "button" : undefined}
      tabIndex={seekable ? (tabStop ? 0 : -1) : undefined}
      onFocus={seekable ? () => onFocus(event.id) : undefined}
      onClick={
        seekable
          ? () => dispatch(setCurrentTimeStepIndex(seekLocalIndex))
          : undefined
      }
      title={seekable ? "Jump to this moment" : undefined}
    >
      <span className="text-subdim tabular min-w-[54px] font-mono text-[10px]">
        {time}
      </span>
      <span
        className={`h-[5px] w-[5px] flex-shrink-0 self-center rounded-full ${dotClass}`}
      />
      <span
        className={[
          "flex-1 text-[11.5px] leading-[1.5] tracking-[-0.005em]",
          messageDimmed ? "text-dim" : "text-text",
        ].join(" ")}
      >
        {event.message}
      </span>
    </Row>
  );
}

export function eventSeekLocalIndex(
  event: LogEvent,
  bufferStart: number,
  total: number,
): number | null {
  if (event.timeIndex === undefined) return null;
  const local = event.timeIndex - bufferStart;
  return local >= 0 && local <= total - 1 ? local : null;
}

function severityDotClass(severity: EventSeverity): string {
  switch (severity) {
    case "user":
      return "bg-accent shadow-[0_0_6px_var(--color-accent)]";
    case "warn":
      return "bg-amber shadow-[0_0_6px_var(--color-amber)]";
    case "info":
    default:
      return "bg-white/[0.18]";
  }
}

function formatHms(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}
