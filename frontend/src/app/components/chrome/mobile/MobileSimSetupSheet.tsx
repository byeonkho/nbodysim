"use client";

import { EpochInput } from "@/app/components/chrome/simSetup/EpochInput";
import { useState, useId } from "react";
import { useSimulationSetup } from "@/app/components/chrome/simSetup/useSimulationSetup";
import { Drawer } from "vaul";
import {
  FRAME_LABELS,
  INTEGRATORS,
  TIME_UNITS,
  type TimeUnit,
} from "@/app/constants/SimParams";
import { CollisionToggle } from "../simSetup/CollisionToggle";
import { PlaybackQualityPicker } from "@/app/components/chrome/PlaybackQualityPicker";
import {
  SystemPicker,
  ScenarioBodies,
} from "@/app/components/chrome/simSetup/SystemPicker";
import { BodyCatalogPane } from "@/app/components/chrome/simSetup/BodyCatalogPane";
import {
  REFERENCE_FRAME_COPY,
  INTEGRATOR_COPY,
  INTEGRATOR_HELP,
  TIME_STEP_COPY,
  PLAYBACK_QUALITY_COPY,
} from "@/app/constants/glossaryTooltipCopy";

// Inline tap-to-reveal field wrapper. The (i) button toggles an explanation
// paragraph directly below the control — no portal, no positioning needed on
// touch devices.
function Field({
  label,
  controlId,
  help,
  note,
  accent,
  children,
}: {
  label: string;
  controlId?: string;
  /** Plain-English explanation revealed on tapping the (i) button. */
  help?: React.ReactNode;
  /** Persistent helper line shown inside the box, below the control. */
  note?: React.ReactNode;
  /** Accent treatment (used for the headline Integrator field). */
  accent?: boolean;
  children: React.ReactNode;
}) {
  const [showHelp, setShowHelp] = useState(false);
  return (
    <div className="mb-4">
      <div className="mb-1.5 flex items-center gap-1.5">
        {controlId ? (
          <label
            htmlFor={controlId}
            className={accent ? "eyebrow text-accent" : "eyebrow"}
          >
            {label}
          </label>
        ) : (
          <span className={accent ? "eyebrow text-accent" : "eyebrow"}>
            {label}
          </span>
        )}
        {help != null && (
          <button
            type="button"
            aria-label={`What is ${label}?`}
            aria-expanded={showHelp}
            onClick={() => setShowHelp((v) => !v)}
            className="grid h-4 w-4 place-items-center rounded-full text-dim transition-colors hover:text-hi"
          >
            <span className="text-[10px] font-semibold">i</span>
          </button>
        )}
      </div>
      <div
        className={`rounded-lg border px-3 py-2.5 ${
          accent
            ? "border-[rgba(164,168,255,0.28)] bg-[rgba(164,168,255,0.06)]"
            : "border-white/[0.08] bg-white/[0.04]"
        }`}
      >
        {children}
        {note != null && (
          <p className="mt-1.5 text-[11px] leading-[1.4] text-dim">{note}</p>
        )}
      </div>
      {showHelp && help != null && (
        <p className="mt-1.5 px-0.5 text-[11px] leading-[1.5] text-dim">
          {help}
        </p>
      )}
    </div>
  );
}

interface MobileSimSetupSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function MobileSimSetupSheet({
  open,
  onOpenChange,
}: MobileSimSetupSheetProps) {
  const formId = useId();
  const {
    selectedBodies,
    toggleBody,
    setMany,
    setSelection,
    scenario,
    setScenario,
    mergeOnContact,
    setMergeOnContact,
    bodyCount,
    epoch,
    setEpoch,
    epochHelp,
    maxStep,
    frame,
    setFrame,
    integrator,
    setIntegrator,
    timeUnit,
    setTimeUnit,
    fidelityBucket,
    setFidelityBucket,
    invalidDraft,
    busy,
    submitMsg,
    handleSubmit,
  } = useSimulationSetup(open, () => onOpenChange(false));

  // Mount guard: vaul renders server-side and the portal needs document.
  if (typeof document === "undefined") return null;

  const selectClass =
    "w-full appearance-none bg-transparent text-sm text-hi outline-none focus:outline-solid focus:outline-2 focus:outline-offset-4 focus:outline-accent";

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-[45] bg-black/50" />
        <Drawer.Content
          aria-describedby={undefined}
          className="glass-dock pointer-events-auto fixed inset-x-0 bottom-0 z-50 flex h-[92dvh] flex-col text-text"
          // Inset all content past the side safe areas (landscape notch /
          // rounded corners); the glass still spans edge to edge behind it.
          style={{
            backgroundColor: "rgba(20, 22, 30, 0.95)",
            paddingLeft: "env(safe-area-inset-left, 0px)",
            paddingRight: "env(safe-area-inset-right, 0px)",
          }}
        >
          <Drawer.Handle className="my-2 shrink-0" />

          {/* Header */}
          <div className="flex shrink-0 items-start justify-between border-b border-white/[0.06] px-5 pb-4 pt-1">
            <div>
              <p
                className="eyebrow text-accent"
                style={{ letterSpacing: "0.22em" }}
              >
                Simulation parameters
              </p>
              <Drawer.Title className="mt-1 text-lg font-semibold tracking-tight text-hi">
                Configure simulation
              </Drawer.Title>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => onOpenChange(false)}
              className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/[0.08] bg-white/[0.03] text-dim hover:text-hi"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 14 14"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                fill="none"
              >
                <path d="M3 3l8 8M11 3l-8 8" />
              </svg>
            </button>
          </div>

          {/* Scrolling body */}
          <div className="flex-1 overflow-y-auto px-5 pt-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <span className="eyebrow text-accent">System</span>
              <SystemPicker scenario={scenario} onSelect={setScenario} />
            </div>
            {scenario && (
              <p className="mb-4 text-sm leading-relaxed text-[#bfc2cf]">
                {scenario.description}
              </p>
            )}
            <CollisionToggle enabled={mergeOnContact} onChange={setMergeOnContact} />
            {/* Epoch */}
            <Field
              controlId={`${formId}-epoch`}
              label="Epoch"
              help={epochHelp}
            >
              <EpochInput
                id={`${formId}-epoch`}
                value={epoch}
                onChange={setEpoch}
              />
            </Field>

            {/* Reference frame */}
            <Field
              controlId={`${formId}-frame`}
              label="Reference frame"
              help={
                scenario
                  ? "The center of mass stays at the origin."
                  : REFERENCE_FRAME_COPY
              }
            >
              <select
                id={`${formId}-frame`}
                value={frame}
                disabled={!!scenario}
                onChange={(e) => setFrame(e.target.value)}
                className={selectClass}
                style={{ colorScheme: "dark" }}
              >
                {(scenario ? [frame] : FRAME_LABELS).map((f) => (
                  <option key={f} value={f} className="bg-bg">
                    {f}
                  </option>
                ))}
              </select>
            </Field>

            {/* Integrator (accent-highlighted: the headline numerical-engine knob) */}
            <Field
              controlId={`${formId}-integrator`}
              accent
              label="Integrator"
              help={INTEGRATOR_COPY}
              note={INTEGRATOR_HELP}
            >
              <select
                id={`${formId}-integrator`}
                value={integrator}
                onChange={(e) => setIntegrator(e.target.value)}
                className="w-full appearance-none bg-transparent text-sm font-medium text-accent outline-none focus:outline-solid focus:outline-2 focus:outline-offset-4 focus:outline-accent"
                style={{ colorScheme: "dark" }}
              >
                {INTEGRATORS.map(([v, l]) => (
                  <option
                    key={v}
                    value={v}
                    className="bg-bg font-normal text-hi"
                  >
                    {l}
                  </option>
                ))}
              </select>
            </Field>

            {/* Time unit + delta-t */}
            <Field
              controlId={`${formId}-time-unit`}
              label="Maximum time step"
              help={TIME_STEP_COPY}
            >
              <div className="flex items-center gap-3">
                <select
                  id={`${formId}-time-unit`}
                  value={timeUnit}
                  onChange={(e) => setTimeUnit(e.target.value as TimeUnit)}
                  className={`${selectClass} flex-1`}
                  style={{ colorScheme: "dark" }}
                >
                  {TIME_UNITS.map((u) => (
                    <option key={u} value={u} className="bg-bg">
                      {u}
                    </option>
                  ))}
                </select>
                <span className="shrink-0 font-mono text-sm tabular text-dim">
                  {maxStep}
                </span>
              </div>
            </Field>

            {/* Playback quality */}
            <Field label="Playback quality" help={PLAYBACK_QUALITY_COPY}>
              <PlaybackQualityPicker
                bucket={fidelityBucket}
                onChange={setFidelityBucket}
              />
            </Field>

            {/* Bodies catalog */}
            <div className="mb-2">
              <div className="eyebrow mb-2">Bodies</div>
            </div>
            <div className="mb-6 flex min-h-0 flex-col">
              {scenario ? (
                <ScenarioBodies scenario={scenario} compact />
              ) : (
                <BodyCatalogPane
                  selected={selectedBodies}
                  onToggleBody={toggleBody}
                  onSetMany={setMany}
                  onSetSelection={setSelection}
                />
              )}
            </div>
          </div>

          {/* Sticky footer. Bottom pad clears the home indicator so the Run
              button is never tucked under it. */}
          <div
            className="shrink-0 border-t border-white/[0.06] px-5 pt-4"
            style={{
              paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1rem)",
            }}
          >
            <div className="flex items-center gap-3">
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] tabular text-dim">
                {integrator.toUpperCase()} ·{" "}
                {!scenario && <>{frame.split(" ")[0]} · </>}
                <span className="text-accent">{bodyCount} bodies</span>
              </span>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={invalidDraft || busy}
                className="flex h-11 shrink-0 items-center gap-2 rounded-chip px-5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  background: invalidDraft
                    ? "rgba(255,255,255,0.06)"
                    : "linear-gradient(180deg, #c4c8ff 0%, #9298ee 100%)",
                  color: invalidDraft ? "var(--color-subdim)" : "#16182a",
                  boxShadow: invalidDraft
                    ? "none"
                    : "0 0 0 3px rgba(164,168,255,0.18), 0 4px 14px rgba(146,152,238,0.45)",
                }}
              >
                <span aria-hidden className="inline-flex">
                  {busy ? (
                    <span
                      className="inline-block h-[13px] w-[13px] animate-spin rounded-full border-2 border-current/30 border-t-current"
                      aria-hidden
                    />
                  ) : (
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 13 13"
                      fill="currentColor"
                      aria-hidden
                    >
                      <path d="M3 2l8 4.5L3 11V2z" />
                    </svg>
                  )}
                </span>
                <span key={busy ? "progress" : "idle"}>
                  {submitMsg ?? "Run simulation"}
                </span>
              </button>
            </div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
