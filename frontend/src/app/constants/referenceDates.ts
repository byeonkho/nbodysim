// First and last selectable UTC milliseconds inside the bundled DE440 time span.
export const MIN_EPOCH = "1989-12-27T23:59:03.817";
export const MAX_EPOCH = "2150-01-21T23:58:50.815";
export const MIN_MS = Date.parse(MIN_EPOCH + "Z");
export const MAX_MS = Date.parse(MAX_EPOCH + "Z");

export function hasReferenceDate(utcMs: number) {
  return utcMs >= MIN_MS && utcMs <= MAX_MS;
}
