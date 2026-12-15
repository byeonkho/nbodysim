"use client";

import { forwardRef } from "react";

interface TourTooltipProps {
  eyebrow: string;
  copy: string;
  current: number;
  total: number;
  primary: string;
  onPrimary: () => void;
  onBack?: () => void;
  onSkip: () => void;
}

export const TourTooltip = forwardRef<HTMLDivElement, TourTooltipProps>(
  function TourTooltip(
    { eyebrow, copy, current, total, primary, onPrimary, onBack, onSkip },
    ref,
  ) {
    return (
      <div
        ref={ref}
        role="dialog"
        aria-label="Intro tour"
        aria-describedby="tour-copy"
        tabIndex={-1}
        className="glass p-4 outline-none"
        style={{ background: "rgba(20, 22, 32, 0.96)" }}
      >
        <div className="mb-2 flex items-center justify-between">
          <span className="eyebrow text-accent">{eyebrow}</span>
          <span className="text-[#b1b4be] text-xs tabular-nums">
            {current} / {total}
          </span>
        </div>
        <p
          id="tour-copy"
          aria-live="polite"
          className="text-hi text-[14px] leading-relaxed"
        >
          {copy}
        </p>
        <div className="mt-4 flex items-center gap-4 text-[13px]">
          <button
            type="button"
            onClick={onSkip}
            className="text-[#b1b4be] hover:text-hi mr-auto py-2"
          >
            {!onBack
              ? "I'll explore solo"
              : current === total
                ? "Finish"
                : "Skip"}
          </button>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="text-hi hover:text-accent py-2"
            >
              Back
            </button>
          )}
          <button
            type="button"
            onClick={onPrimary}
            className="bg-accent rounded-lg px-4 py-2 font-semibold text-[#16182a] hover:brightness-110"
          >
            {primary}
          </button>
        </div>
      </div>
    );
  },
);
