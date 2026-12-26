"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useDispatch, useSelector } from "react-redux";
import { finishTour, selectTourStep } from "@/app/store/slices/TourSlice";
import type { AppDispatch } from "@/app/store/Store";
import { useSimulationSetup } from "./useSimulationSetup";
import { SimParamsPane } from "@/app/components/chrome/simSetup/SimParamsPane";
import {
  SystemPicker,
  ScenarioBodies,
} from "@/app/components/chrome/simSetup/SystemPicker";
import { BodyCatalogPane } from "@/app/components/chrome/simSetup/BodyCatalogPane";

// Centered two-pane Sim Setup modal: simulation params (left) + body catalog
// (right). Replaces the left-anchored SimSetupDrawer. Radix Dialog substrate is
// kept (focus trap, Esc, scroll-lock, portal a11y); the scene scrim stays
// visible behind so you can see what you're configuring against. Params are a
// draft committed on Run, so close/Esc/scrim-click discards.

interface SimSetupModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SimSetupModal({ open, onOpenChange }: SimSetupModalProps) {
  const dispatch = useDispatch<AppDispatch>();

  const tourStep = useSelector(selectTourStep);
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
    reset,
  } = useSimulationSetup(open, () => {
    if (tourStep === "setup") dispatch(finishTour());
    onOpenChange(false);
  });

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className="fixed inset-0 z-40 transition-opacity duration-200 ease-out data-[state=closed]:opacity-0 data-[state=open]:opacity-100"
          style={{
            background: "rgba(5,6,12,0.45)",
            backdropFilter: "blur(3px)",
            WebkitBackdropFilter: "blur(3px)",
          }}
        />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 z-50 flex -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden transition-[transform,opacity] duration-200 ease-out data-[state=closed]:scale-95 data-[state=closed]:opacity-0 data-[state=open]:scale-100 data-[state=open]:opacity-100"
          style={{
            width: 1180,
            height: 800,
            maxWidth: "calc(100vw - 48px)",
            maxHeight: "calc(100vh - 48px)",
            background: "rgba(20,22,30,0.62)",
            backdropFilter: "blur(22px) saturate(150%)",
            WebkitBackdropFilter: "blur(22px) saturate(150%)",
            border: "1px solid rgba(255,255,255,0.06)",
            borderRadius: 18,
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,0.06), 0 40px 120px rgba(0,0,0,0.7), 0 0 0 1px rgba(164,168,255,0.12)",
          }}
        >
          {/* Header */}
          <div
            className="flex items-start justify-between border-b border-white/[0.06]"
            style={{
              padding: "20px 28px 18px",
              background:
                "linear-gradient(180deg, rgba(164,168,255,0.07) 0%, transparent 100%)",
            }}
          >
            <div>
              <p
                className="eyebrow text-accent"
                style={{ letterSpacing: "0.22em" }}
              >
                Simulation parameters
              </p>
              <Dialog.Title className="text-hi mt-[5px] text-[21px] font-semibold tracking-[-0.02em]">
                Configure simulation
              </Dialog.Title>
              <Dialog.Description className="text-dim mt-[5px] max-w-[560px] text-[12.5px] leading-[1.45]">
                Choose the solar system or a gravity scenario. Changes apply
                when you run the simulation.
              </Dialog.Description>
            </div>
            <div className="ml-auto mr-5 flex items-center gap-3">
              <span className="eyebrow text-accent">System</span>
              <SystemPicker scenario={scenario} onSelect={setScenario} />
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="text-dim hover:text-hi grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/[0.08] bg-white/[0.03]"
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
            </Dialog.Close>
          </div>

          {/* Body — two panes */}
          <div className="flex min-h-0 flex-1">
            <SimParamsPane
              mergeOnContact={mergeOnContact}
              onMergeChange={setMergeOnContact}
              epoch={epoch}
              epochHelp={epochHelp}
              maxStep={maxStep}
              onEpoch={setEpoch}
              frame={frame}
              onFrame={setFrame}
              integrator={integrator}
              onIntegrator={setIntegrator}
              timeUnit={timeUnit}
              onTimeUnit={setTimeUnit}
              fidelityBucket={fidelityBucket}
              onFidelity={setFidelityBucket}
            />
            {scenario ? (
              <ScenarioBodies scenario={scenario} />
            ) : (
              <BodyCatalogPane
                selected={selectedBodies}
                onToggleBody={toggleBody}
                onSetMany={setMany}
                onSetSelection={setSelection}
              />
            )}
          </div>

          {/* Footer */}
          <div
            className="flex items-center gap-4 border-t border-white/[0.06]"
            style={{
              padding: "16px 28px",
              background: "rgba(255,255,255,0.02)",
            }}
          >
            <button
              type="button"
              onClick={reset}
              className="text-dim text-[12.5px]"
              style={{ letterSpacing: "-0.005em" }}
            >
              Reset to defaults
            </button>
            <div className="flex-1" />
            <div className="text-dim tabular font-mono text-[11.5px]">
              {integrator.toUpperCase()} ·{" "}
              {scenario?.title ?? frame.split(" ")[0]} ·{" "}
              <span className="text-accent">{bodyCount} bodies</span>
            </div>
            <button
              type="button"
              data-testid="run-sim"
              onClick={handleSubmit}
              disabled={invalidDraft || busy}
              className="flex items-center gap-2.5 text-[14px] font-semibold disabled:cursor-not-allowed"
              style={{
                padding: "12px 28px",
                borderRadius: 11,
                border: "1px solid rgba(196,200,255,0.85)",
                letterSpacing: "-0.005em",
                background: invalidDraft
                  ? "rgba(255,255,255,0.06)"
                  : "linear-gradient(180deg, #c4c8ff 0%, #9298ee 100%)",
                color: invalidDraft ? "var(--color-subdim)" : "#16182a",
                opacity: invalidDraft ? 0.6 : 1,
                boxShadow: invalidDraft
                  ? "none"
                  : "0 0 0 3px rgba(164,168,255,0.18), 0 6px 20px rgba(146,152,238,0.5), inset 0 1px 0 rgba(255,255,255,0.55)",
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
                    width="13"
                    height="13"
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
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
