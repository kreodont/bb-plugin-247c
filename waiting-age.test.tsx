// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PlanningTimeZone } from "./day-zone.js";
import { timeUntil, WaitingAge, WaitingStatus, waitingDays } from "./waiting-age.js";

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("counts local calendar days across midnight and daylight saving changes", () => {
  const now = new Date("2026-10-12T21:05:00Z");
  expect(waitingDays("2026-10-12T20:55:00Z", "Europe/Berlin", now)).toBe(0);
  expect(waitingDays("2026-10-12T20:55:00Z", "Europe/Athens", now)).toBe(1);
  expect(waitingDays("2026-03-28T23:30:00Z", "Europe/Berlin", new Date("2026-03-29T22:30:00Z"))).toBe(1);
  expect(waitingDays("2026-10-24T22:30:00Z", "Europe/Berlin", new Date("2026-10-25T23:30:00Z"))).toBe(1);
  expect(waitingDays("2026-10-09T12:00:00Z", "Europe/Athens", now)).toBe(4);
  expect(waitingDays("2026-10-20T12:00:00Z", "Europe/Athens", now)).toBe(0);
  expect(waitingDays(null, "UTC", now)).toBeNull();
  expect(waitingDays("invalid", "UTC", now)).toBeNull();
});

it("refreshes at midnight and after focus without a task update", () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-12T20:59:30Z"));
  const view = render(<PlanningTimeZone.Provider value="Europe/Athens"><WaitingStatus since="2026-10-12T10:00:00Z" /></PlanningTimeZone.Provider>);
  expect(screen.getByText("Waiting for response · today").title).toBe("Waiting since 12 Oct 2026, 13:00 (Europe/Athens)");
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(screen.getByText("Waiting for response · 1 day")).toBeTruthy();
  vi.setSystemTime(new Date("2026-10-15T10:00:00Z"));
  fireEvent.focus(window);
  expect(screen.getByText("Waiting for response · 3 days")).toBeTruthy();
  view.unmount(); expect(vi.getTimerCount()).toBe(0);
});

it("does not invent an age for missing history", () => {
  const view = render(<><WaitingStatus since={null} /><WaitingAge since={null} /></>);
  expect(screen.getByText("Waiting for response").title).toBe("Waiting start date is unavailable");
  expect(view.container.querySelectorAll("span")).toHaveLength(1);
});

it("shortens the age for lists and explains it in the tooltip", () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-12T12:00:00Z"));
  render(<PlanningTimeZone.Provider value="UTC"><WaitingAge since="2026-10-06T10:00:00Z" /><WaitingAge since="2026-10-12T10:00:00Z" label="Chat open since" /></PlanningTimeZone.Provider>);
  expect(screen.getByText("6 days").title).toBe("Waiting since 6 Oct 2026, 10:00 (UTC)");
  expect(screen.getByText("today").title).toBe("Chat open since 12 Oct 2026, 10:00 (UTC)");
});

it("counts down to a planned check in calendar days, then hours and minutes", () => {
  const now = new Date("2026-12-23T10:45:00Z"), left = (dueAt: string) => timeUntil(dueAt, "Asia/Tokyo", now);
  expect(left("2027-01-23T00:00:00Z")).toBe("in 31 days"); expect(left("2026-12-25T00:00:00Z")).toBe("in 2 days");
  // Less than a day away, but on the next calendar date.
  expect(left("2026-12-24T00:00:00Z")).toBe("tomorrow");
  expect(left("2026-12-23T14:00:00Z")).toBe("in 3 h"); expect(left("2026-12-23T11:15:00Z")).toBe("in 30 min");
  expect(left("2026-12-23T10:45:00Z")).toBe("queued"); expect(left("2026-12-20T00:00:00Z")).toBe("queued");
});
