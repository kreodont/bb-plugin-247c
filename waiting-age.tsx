import { useEffect, useState } from "react";
import { localDay } from "./day-contracts.js";
import { usePlanningTimeZone } from "./day-zone.js";

export function waitingDays(since: string | null | undefined, timeZone: string, now = new Date()): number | null {
  if (!since || !Number.isFinite(Date.parse(since))) return null;
  return Math.max(0, calendarDays(new Date(since), now, timeZone));
}
// Compare calendar dates, not 24-hour durations: DST and the local midnight
// boundary must behave like the rest of the day planner.
function calendarDays(from: Date, to: Date, timeZone: string) {
  const day = (date: Date) => Date.parse(`${localDay(date, timeZone)}T00:00:00Z`);
  return Math.round((day(to) - day(from)) / 86_400_000);
}

/** How soon a planned moment comes. A check that is due waits for a free worker. */
export function timeUntil(dueAt: string, timeZone: string, now = new Date()): string {
  const due = new Date(dueAt), minutes = Math.ceil((due.getTime() - now.getTime()) / 60_000), days = calendarDays(now, due, timeZone);
  if (minutes <= 0) return "queued";
  if (days === 0) return minutes < 60 ? `in ${minutes} min` : `in ${Math.round(minutes / 60)} h`;
  return days === 1 ? "tomorrow" : `in ${days} days`;
}

const age = (days: number) => days === 0 ? "today" : `${days} ${days === 1 ? "day" : "days"}`;
/** The current time, refreshed every minute and when the window comes back. */
export function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return now;
}
function useWaitingAge(since?: string | null, label = "Waiting since") {
  const timeZone = usePlanningTimeZone(), now = useNow();
  const days = waitingDays(since, timeZone, now);
  const title = days === null ? "Waiting start date is unavailable" : `${label} ${new Intl.DateTimeFormat("en-GB", {
    timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(since!))} (${timeZone})`;
  return { days, title };
}

export function WaitingStatus({ since }: { since?: string | null }) {
  const { days, title } = useWaitingAge(since);
  return <span title={title}>Waiting for response{days !== null && ` · ${age(days)}`}</span>;
}

/** Lists already say what is waiting, so only the age remains. */
export function WaitingAge({ since, label }: { since?: string | null; label?: string }) {
  const { days, title } = useWaitingAge(since, label);
  return days === null ? null : <span title={title} className="whitespace-nowrap tabular-nums">{age(days)}</span>;
}
