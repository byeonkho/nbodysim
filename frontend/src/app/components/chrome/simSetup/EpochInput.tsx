// First and last selectable UTC milliseconds inside the bundled DE440 time span.
const MIN_EPOCH = "1989-12-27T23:59:03.817";
const MAX_EPOCH = "2150-01-21T23:58:50.815";
const MIN_MS = Date.parse(MIN_EPOCH + "Z");
const MAX_MS = Date.parse(MAX_EPOCH + "Z");

export function isSupportedEpoch(epoch: string): boolean {
  // The picker has no timezone. The API interprets its value as UTC.
  const ms = Date.parse(epoch + "Z");
  return ms >= MIN_MS && ms <= MAX_MS;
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
