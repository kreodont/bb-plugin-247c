const DAY_MS = 24 * 60 * 60 * 1000;
const PACIFIC_OFFSET_MS = 8 * 60 * 60 * 1000;
const OVERLAP_MS = 5 * 60 * 1000;
const calendarDate = (time: number) => new Date(time).toISOString().slice(0, 10).replaceAll("-", "/");

// The Gmail connector advertises calendar dates; Unix seconds can silently
// return empty or unrelated results. Cover both Gmail's Pacific-midnight date
// semantics and UTC gateways. Full reads still enforce the run's exact cutoff.
export function gmailSearchRange(since: string, until: string): string {
  return `after:${calendarDate(Date.parse(since) - OVERLAP_MS - PACIFIC_OFFSET_MS)} ${gmailSearchBefore(until)}`;
}

export function gmailSearchBefore(until: string): string {
  return `before:${calendarDate(Date.parse(until) + DAY_MS)}`;
}

export function gmailResultEstimate(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !/^[0-9]+$/.test(value))) return undefined;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}
