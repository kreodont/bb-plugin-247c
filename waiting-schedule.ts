import { z } from "zod";
import { shiftDay } from "./day-contracts.js";

export const waitingScheduleSchema = z.object({
  id: z.uuid(),
  dueAt: z.iso.datetime(),
  kind: z.enum(["custom", "monthly"]),
  state: z.enum(["scheduled", "skipped", "opening", "sending", "failed", "uncertain"]),
  threadId: z.string().optional(),
}).strict();
export type WaitingSchedule = z.infer<typeof waitingScheduleSchema>;

export const waitingChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("schedule"), localTime: z.string().length(16), timeZone: z.string().min(1).max(100) }).strict(),
  z.object({ action: z.literal("cancel") }).strict(),
  z.object({ action: z.literal("retry") }).strict(),
]);
export type WaitingChange = z.infer<typeof waitingChangeSchema>;

export function wallMinute(date: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// A wall minute may occur zero or twice when clocks change. Try the offsets
// on both sides and require a unique round trip in the planning time zone.
export function scheduledInstant(localTime: string, timeZone: string, now: number): string {
  const asUtc = (minute: string) => Date.parse(`${minute}:00Z`);
  const base = asUtc(localTime);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localTime) || !Number.isFinite(base) || new Date(base).toISOString().slice(0, 16) !== localTime)
    throw new Error("Choose a valid date and time.");
  const matches = new Set<number>();
  for (const sample of [base - 86400000, base, base + 86400000]) {
    const instant = base - (asUtc(wallMinute(new Date(sample), timeZone)) - sample);
    if (Number.isFinite(instant) && wallMinute(new Date(instant), timeZone) === localTime) matches.add(instant);
  }
  if (!matches.size) throw new Error("The clocks skip this time. Choose a different time.");
  if (matches.size > 1) throw new Error("This time occurs twice when the clocks change. Choose a different time.");
  const [instant] = matches;
  if (instant <= now) throw new Error("Choose a time in the future.");
  return new Date(instant).toISOString();
}

// Use the first 09:00 after a full local calendar month. Clamp the 29th–31st
// to the last day of a shorter month. Only newly enrolled tasks use the floor
// at the next morning slot. Saved dates survive downtime and fire on restart.
export function monthlyCheckAt(since: string, timeZone: string, now: number): string {
  const started = wallMinute(new Date(since), timeZone);
  const first = new Date(`${started.slice(0, 7)}-01T12:00Z`);
  first.setUTCMonth(first.getUTCMonth() + 1);
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const anniversary = shiftDay(first.toISOString().slice(0, 10), Math.min(Number(started.slice(8, 10)), last) - 1);
  const today = wallMinute(new Date(now), timeZone);
  const threshold = `${anniversary}${started.slice(10)}`;
  const after = today > threshold ? today : threshold;
  const day = after.slice(0, 10);
  return scheduledInstant(`${after.slice(11) >= "09:00" ? shiftDay(day, 1) : day}T09:00`, timeZone, now);
}
