import { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { DEFAULT_SELECTED } from "@/app/constants/BodyCatalog";
import {
  BODY_DISPLAY,
  toBodyKey,
  type BodyKey,
} from "@/app/constants/BodyVisuals";
import {
  FIDELITY_BUCKETS,
  INTEGRATOR_DEFAULT_BUCKETS,
  type FidelityBucket,
} from "@/app/constants/PlaybackQuality";
import {
  DEFAULT_FRAME,
  TIME_UNITS,
  type TimeUnit,
} from "@/app/constants/SimParams";
import { currentLaunchEpoch, isCurrentLaunch } from "@/app/store/launchEpoch";
import type { AppDispatch } from "@/app/store/Store";
import {
  selectLastSimRequest,
  type LastSimRequest,
} from "@/app/store/slices/SimulationSlice";
import { matchPresetClip } from "@/app/utils/presetClipMatch";
import {
  PRESET_EPOCH,
  PRESET_INTEGRATOR,
  PRESET_TIME_UNIT,
  runSimulation,
} from "@/app/utils/runSimulation";
import { runStaticClip } from "@/app/utils/runStaticClip";
import { isSupportedEpoch } from "./EpochInput";

function draftFrom(request: LastSimRequest | null) {
  const integrator = request?.integrator ?? PRESET_INTEGRATOR;
  return {
    selectedBodies: new Set(
      request
        ? request.celestialBodyNames
            .map(toBodyKey)
            .filter((key) => key !== null)
        : DEFAULT_SELECTED,
    ),
    epoch: request?.date ?? PRESET_EPOCH,
    frame: request?.frame ?? DEFAULT_FRAME,
    integrator,
    timeUnit:
      TIME_UNITS.find((unit) => unit === request?.timeStepUnit) ??
      PRESET_TIME_UNIT,
    fidelityBucket:
      FIDELITY_BUCKETS.find((bucket) => bucket === request?.fidelityBucket) ??
      INTEGRATOR_DEFAULT_BUCKETS[integrator] ??
      "medLow",
  };
}

export function useSimulationSetup(open: boolean, onLaunched: () => void) {
  const dispatch = useDispatch<AppDispatch>();
  const request = useSelector(selectLastSimRequest);
  const [draft, setDraft] = useState(() => draftFrom(request));
  const [wasOpen, setWasOpen] = useState(open);
  const [submitMsg, setSubmitMsg] = useState<string | null>(null);

  // Reopen from the committed run. A launch finishing while the builder is
  // open must not overwrite edits in progress.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setDraft(draftFrom(request));
  }

  const { selectedBodies, epoch, frame, integrator, timeUnit, fidelityBucket } =
    draft;
  const invalidDraft = selectedBodies.size === 0 || !isSupportedEpoch(epoch);
  const busy = submitMsg !== null;

  function setMany(keys: readonly BodyKey[], enable: boolean) {
    setDraft((current) => {
      const next = new Set(current.selectedBodies);
      for (const key of keys) {
        if (enable) next.add(key);
        else next.delete(key);
      }
      return { ...current, selectedBodies: next };
    });
  }

  async function handleSubmit() {
    if (invalidDraft || busy) return;
    const params = {
      frame,
      integrator,
      timeStepUnit: timeUnit,
      fidelityBucket,
    };
    const clipId = matchPresetClip({
      ...params,
      bodyKeys: selectedBodies,
      epoch,
    });
    setSubmitMsg("Starting simulation…");
    try {
      if (clipId !== null) {
        const pending = runStaticClip(dispatch, clipId);
        const clipEpoch = currentLaunchEpoch();
        const played = await pending.catch(() => false);
        if (played === "superseded" || !isCurrentLaunch(clipEpoch)) return;
        if (played) {
          onLaunched();
          return;
        }
      }

      // Only a missing or unusable clip falls back to a live preset run.
      const ok = await runSimulation(
        dispatch,
        {
          ...params,
          celestialBodyNames: Array.from(
            selectedBodies,
            (key) => BODY_DISPLAY[key],
          ),
          date: epoch,
        },
        {
          onRetry: () =>
            setSubmitMsg(
              "Waking up the simulator, this can take a few seconds…",
            ),
        },
      );
      if (ok) onLaunched();
    } finally {
      setSubmitMsg(null);
    }
  }

  return {
    ...draft,
    busy,
    submitMsg,
    invalidDraft,
    handleSubmit,
    setEpoch: (epoch: string) => setDraft({ ...draft, epoch }),
    setFrame: (frame: string) => setDraft({ ...draft, frame }),
    setTimeUnit: (timeUnit: TimeUnit) => setDraft({ ...draft, timeUnit }),
    setFidelityBucket: (fidelityBucket: FidelityBucket) =>
      setDraft({ ...draft, fidelityBucket }),
    setIntegrator: (integrator: string) =>
      setDraft({
        ...draft,
        integrator,
        fidelityBucket: INTEGRATOR_DEFAULT_BUCKETS[integrator] ?? "medLow",
      }),
    setMany,
    toggleBody: (key: BodyKey) => setMany([key], !selectedBodies.has(key)),
    setSelection: (keys: BodyKey[]) =>
      setDraft({ ...draft, selectedBodies: new Set(keys) }),
    reset: () => setDraft(draftFrom(null)),
  };
}
