const DAY_MS = 24 * 60 * 60 * 1000;
const PACIFIC_OFFSET_MS = 8 * 60 * 60 * 1000;
const OVERLAP_MS = 5 * 60 * 1000;
const calendarDate = (time: number) => new Date(time).toISOString().slice(0, 10).replaceAll("-", "/");

// The Gmail connector advertises calendar dates; Unix seconds can silently
// return empty or unrelated results. Cover both Gmail's Pacific-midnight date
// semantics and UTC gateways. Full reads still enforce the run's exact cutoff.
// Calendar-day partitions keep longer recovery windows below the connector's
// page limit where possible. Adjacent boundaries are inclusive/exclusive, so
// they cover the same conservative interval without gaps. Threads are deduped
// by ID before full reads; an incomplete individual day remains incomplete.
export function* gmailSearchRanges(since: string, until: string): Generator<string> {
  const first = Math.floor((Date.parse(since) - OVERLAP_MS - PACIFIC_OFFSET_MS) / DAY_MS) * DAY_MS;
  const end = Math.floor(Date.parse(until) / DAY_MS) * DAY_MS + DAY_MS;
  for (let day = first; day < end; day += DAY_MS) {
    yield `after:${calendarDate(day)} before:${calendarDate(day + DAY_MS)}`;
  }
}

export function gmailSearchBefore(until: string): string {
  return `before:${calendarDate(Date.parse(until) + DAY_MS)}`;
}

export function gmailResultEstimate(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !/^[0-9]+$/.test(value))) return undefined;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}
