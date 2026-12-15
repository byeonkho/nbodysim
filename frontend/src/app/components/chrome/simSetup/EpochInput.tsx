import { MIN_EPOCH, MAX_EPOCH, hasReferenceDate } from "@/app/constants/referenceDates";

export function isSupportedEpoch(epoch: string): boolean {
  // The picker has no timezone. The API interprets its value as UTC.
  return hasReferenceDate(Date.parse(epoch + "Z"));
}

export function EpochInput({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const invalid = !isSupportedEpoch(value);
  return (
    <>
      <input
        id={id}
        type="datetime-local"
        step="0.001"
        min={MIN_EPOCH}
        max={MAX_EPOCH}
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        className="text-hi tabular w-full bg-transparent font-mono text-[14px] outline-none focus:outline-solid focus:outline-2 focus:outline-offset-4 focus:outline-accent"
        style={{ colorScheme: "dark" }}
      />
      {invalid && (
        <p id={`${id}-error`} className="mt-1.5 text-xs text-hi">
          Choose a UTC start time between {MIN_EPOCH.replace("T", " ")} and{" "}
          {MAX_EPOCH.replace("T", " ")}.
        </p>
      )}
    </>
  );
}
