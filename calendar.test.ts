import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readCalendar, normalizeCalendarEvent } from "./calendar-reader.js";
import { WORK_CALENDAR } from "./source-connectors.js";
import { CalendarRuntime } from "./calendar-runtime.js";
import { DayPlanning } from "./day-planning.js";
import { fixture } from "./test-support.js";
import * as reader from "./calendar-reader.js";
import * as collector from "./source-collector.js";
import { syncStartSchema, type SyncRun } from "./contracts.js";

const hosts: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => { for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); vi.restoreAllMocks(); });
const event = (id = "first", patch: Record<string, unknown> = {}) => ({ id, summary: "Созвон", start: { dateTime: "2026-09-10T23:30:00+03:00" }, end: { dateTime: "2026-09-11T00:00:00+03:00" }, ...patch });
function connection(answer: (name: string, args: Record<string, unknown>) => unknown | Promise<unknown>) {
  const close = vi.fn(async () => {}), call = vi.fn(async (name: string, args: Record<string, unknown>) => ({ structuredContent: await answer(name, args) }));
  return { connect: async () => ({ call, close }), close, call };
}
const input = () => ({ from: "2026-09-07", through: "2026-09-17", known: [], timeZone: "Europe/Athens", signal: new AbortController().signal });
async function setup() { const f = await fixture(); hosts.push(f); return { f, days: new DayPlanning(f.repo, () => new Date("2026-09-12T00:00:00Z")) }; }

it("retries a transient calendar connection failure before importing meetings", async () => {
  const c = connection(name => name === "list_calendars" ? { calendars: [{ id: WORK_CALENDAR }] } : { events: [event()] });
  const connect = vi.fn(c.connect).mockRejectedValueOnce(new TypeError("fetch failed"));
  expect((await readCalendar(input(), connect)).events).toHaveLength(1);
  expect(connect).toHaveBeenCalledTimes(2);
  expect(c.close).toHaveBeenCalledOnce();
});

it.each(["list_calendars", "list_events", "get_event"])("retries fetch failures during %s without losing meetings", async failedTool => {
  const { days } = await setup();
  days.mergeCalendar([normalizeCalendarEvent(event("known"))!]);
  let failed = false;
  const c = connection(name => {
    if (name === failedTool && !failed) { failed = true; throw new TypeError("fetch failed"); }
    if (name === "list_calendars") return { calendars: [{ id: WORK_CALENDAR }] };
    if (name === "list_events") return { events: [event("new")] };
    return event("known");
  });
  expect((await readCalendar({ ...input(), known: days.calendarItems() }, c.connect)).events).toHaveLength(2);
  expect(c.call.mock.calls.filter(([name]) => name === failedTool)).toHaveLength(2);
  expect(c.close).toHaveBeenCalledOnce();
});

it("stops after three failed reads and preserves previous meetings and manual time", async () => {
  const { days } = await setup();
  days.mergeCalendar([normalizeCalendarEvent(event())!]);
  const item = days.calendarItems()[0];
  days.edit({ id: item.id, revision: item.revision, reportedMinutes: 25, requestId: randomUUID() });
  const before = days.calendarItems();
  const c = connection(name => {
    if (name === "list_calendars") return { calendars: [{ id: WORK_CALENDAR }] };
    throw new TypeError("fetch failed");
  });
  const runtime = new CalendarRuntime(days, async () => true, data => readCalendar(data, c.connect));
  await runtime.start("2026-09-10"); await runtime.settled();
  expect(c.call.mock.calls.filter(([name]) => name === "list_events")).toHaveLength(3);
  expect(days.calendarState()).toMatchObject({ status: "error", lastError: "fetch failed" });
  expect(days.calendarItems()).toEqual(before);
  expect(c.close).toHaveBeenCalledOnce();
});

it("does not retry permanent calendar access failures", async () => {
  const connect = vi.fn(async () => { throw new Error("Calendar catalog: HTTP 401"); });
  await expect(readCalendar(input(), connect)).rejects.toThrow("HTTP 401");
  expect(connect).toHaveBeenCalledOnce();
  const c = connection(() => { throw new Error("HTTP 403 permission denied"); });
  await expect(readCalendar(input(), c.connect)).rejects.toThrow("HTTP 403");
  expect(c.call).toHaveBeenCalledOnce();
  expect(c.close).toHaveBeenCalledOnce();
});

it("cancels the retry wait without opening another calendar connection", async () => {
  const controller = new AbortController();
  const connect = vi.fn(async () => { throw new TypeError("fetch failed"); });
  const result = readCalendar({ ...input(), signal: controller.signal }, connect);
  const rejected = expect(result).rejects.toThrow(/abort/i);
  await vi.waitFor(() => expect(connect).toHaveBeenCalledOnce());
  controller.abort();
  await rejected;
  expect(connect).toHaveBeenCalledOnce();
});

it("reads every calendar page, deduplicates occurrences, and assigns the local meeting date", async () => {
  const { days } = await setup();
  const recurring = event("second", { originalStartTime: { dateTime: "2026-09-11T23:30:00+03:00" }, recurringEventId: "series" });
  const c = connection((name, args) => name === "list_calendars" ? args.pageToken ? { calendars: [{ id: WORK_CALENDAR }] } : { calendars: [{ id: "other" }], nextPageToken: "cal-2" }
    : args.pageToken ? { events: [recurring, event("first")] } : { events: [event("first"), event("all-day", { start: { date: "2026-09-10" }, end: { date: "2026-09-11" } })], nextPageToken: "events-2" });
  const result = await readCalendar(input(), c.connect);
  expect(result.events).toHaveLength(2); expect(result.readCount).toBe(4); expect(c.close).toHaveBeenCalledOnce();
  expect(c.call.mock.calls.filter(([name]) => name === "list_events")[0][1]).toMatchObject({ calendarId: WORK_CALENDAR, timeZone: "Europe/Athens", endTime: "2026-09-18T00:00:00" });
  days.mergeCalendar(result.events);
  expect(days.day("2026-09-10").totals).toMatchObject({ plannedMinutes: 60, reportedMinutes: 60 });
  expect(days.day("2026-09-11").items).toHaveLength(0);
  expect(days.mergeCalendar(result.events).changed).toBe(0);
});

it("rechecks missing events and excludes converted all-day events while preserving manual reports", async () => {
  const { days } = await setup();
  days.mergeCalendar([normalizeCalendarEvent(event("missing"))!, normalizeCalendarEvent(event("converted"))!]);
  let item = days.calendarItems().find(i => i.calendar?.eventId === "converted")!;
  item = days.edit({ id: item.id, revision: item.revision, reportedMinutes: 25, requestId: randomUUID() });
  const c = connection((name) => {
    if (name === "list_calendars") return { calendars: [{ id: WORK_CALENDAR }] };
    if (name === "list_events") return { events: [event("converted", { start: { date: "2026-09-10" }, end: { date: "2026-09-11" } })] };
    throw new Error("HTTP 404 NOT_FOUND");
  });
  days.mergeCalendar((await readCalendar({ ...input(), known: days.calendarItems() }, c.connect)).events);
  expect(days.get(item.id)).toMatchObject({ reportedMinutes: 25, calendar: { status: "excluded" } });
  expect(days.calendarItems().find(i => i.calendar?.eventId === "missing")?.calendar?.status).toBe("cancelled");
  expect(days.report({ date: item.date, period: "day" }).totals).toMatchObject({ plannedMinutes: 0, reportedMinutes: 25 });
});

it.each([
  "403 permission denied",
  "The requested calendar could not be found or has been deleted.",
  "The requested event could not be found or has been deleted. Check your permissions.",
])("does not infer cancellation or apply a partial batch after a read failure (%s)", async message => {
  const { days } = await setup(); days.mergeCalendar([normalizeCalendarEvent(event("missing"))!]);
  const before = days.calendarItems();
  const c = connection(name => {
    if (name === "list_calendars") return { calendars: [{ id: WORK_CALENDAR }] };
    if (name === "list_events") return { events: [event("new")] };
    throw new Error(message);
  });
  const runtime = new CalendarRuntime(days, async () => true, data => readCalendar(data, c.connect));
  await runtime.start("2026-09-10"); await runtime.settled();
  expect(days.calendarState()).toMatchObject({ status: "error", message });
  expect(days.calendarItems()).toEqual(before); expect(c.close).toHaveBeenCalledOnce();
});

const missingEventMessages = [
  "The requested resource could not be found or has been deleted.",
  "The requested event could not be found or has been deleted.",
];

it.each(missingEventMessages)("keeps other meetings and manual time when get_event reports %s", async text => {
  const { days } = await setup();
  days.mergeCalendar([normalizeCalendarEvent(event("removed-auto"))!, normalizeCalendarEvent(event("removed-manual"))!]);
  const manual = days.calendarItems().find(i => i.calendar?.eventId === "removed-manual")!;
  days.edit({ id: manual.id, revision: manual.revision, plannedMinutes: 40, reportedMinutes: 25, requestId: randomUUID() });
  days.saveCalendarState({ ...days.calendarState(), status: "error", message: text, lastError: text, errorSince: days.now() });
  const close = vi.fn(async () => {});
  const runtime = new CalendarRuntime(days, async () => true, data => readCalendar(data, async () => ({ close, call: async name => {
    if (name === "list_calendars") return { structuredContent: { calendars: [{ id: WORK_CALENDAR }] } };
    if (name === "list_events") return { structuredContent: { events: [event("new")] } };
    return { isError: true, content: [{ type: "text", text }] };
  } })));
  await runtime.start("2026-09-10"); await runtime.settled();
  expect(days.calendarState()).toMatchObject({ status: "complete", message: null, lastError: null, errorSince: null, events: 1 });
  expect(days.calendarItems().find(i => i.calendar?.eventId === "removed-auto")).toMatchObject({ calendar: { status: "cancelled" }, reportedMinutes: null });
  expect(days.get(manual.id)).toMatchObject({ calendar: { status: "cancelled" }, plannedMinutes: 40, plannedMode: "manual", reportedMinutes: 25, reportedMode: "manual" });
  expect(days.calendarItems().find(i => i.calendar?.eventId === "new")?.calendar?.status).toBe("confirmed");
  expect(close).toHaveBeenCalledOnce();
});

it.each(["list_calendars", "list_events"].flatMap(tool => missingEventMessages.map(text => [tool, text])))("preserves the whole batch when %s reports %s", async (failedTool, text) => {
  const { days } = await setup(); days.mergeCalendar([normalizeCalendarEvent(event())!]);
  const before = days.calendarItems();
  const runtime = new CalendarRuntime(days, async () => true, data => readCalendar(data, async () => ({ close: async () => {}, call: async name => {
    if (name === failedTool) return { isError: true, content: [{ type: "text", text }] };
    return { structuredContent: { calendars: [{ id: WORK_CALENDAR }] } };
  } })));
  await runtime.start("2026-09-10"); await runtime.settled();
  expect(days.calendarState()).toMatchObject({ status: "error", message: text });
  expect(days.calendarItems()).toEqual(before);
});

it("refuses wrong accounts, repeated pages, malformed dates and recurring masters", async () => {
  const wrong = connection(() => ({ calendars: [{ id: "personal@example.com" }] }));
  await expect(readCalendar(input(), wrong.connect)).rejects.toThrow(/does not contain the work calendar/); expect(wrong.close).toHaveBeenCalledOnce();
  const cycle = connection(name => name === "list_calendars" ? { calendars: [{ id: WORK_CALENDAR }] } : { events: [], nextPageToken: "same" });
  await expect(readCalendar(input(), cycle.connect)).rejects.toThrow(/repeats a page/);
  expect(() => normalizeCalendarEvent(event("bad", { start: { dateTime: "2026-09-10T23:30:00" } }))).toThrow();
  expect(() => normalizeCalendarEvent(event("master", { recurrence: ["RRULE:FREQ=WEEKLY"] }))).toThrow(/recurring series/);
  expect(() => normalizeCalendarEvent({ id: "bad" }, normalizeCalendarEvent(event())!)).toThrow(/no start or end time/);
});

it("keeps imported meetings after cancellation or disposal, even if a connector returns late", async () => {
  const { days } = await setup(); days.mergeCalendar([normalizeCalendarEvent(event())!]); const before = days.calendarItems();
  let finish!: (value: Awaited<ReturnType<typeof readCalendar>>) => void;
  const read = vi.fn(() => new Promise<Awaited<ReturnType<typeof readCalendar>>>(resolve => { finish = resolve; }));
  const runtime = new CalendarRuntime(days, async () => true, read), controller = new AbortController();
  await runtime.start("2026-09-10", controller.signal);
  await runtime.start("2026-09-10"); expect(read).toHaveBeenCalledOnce();
  controller.abort(); finish({ events: [normalizeCalendarEvent(event("new"))!], readCount: 1 }); await runtime.settled();
  expect(days.calendarState().status).toBe("idle"); expect(days.calendarItems()).toEqual(before);
  await runtime.start("2026-09-10"); runtime.dispose(); const state = days.calendarState();
  finish({ events: [], readCount: 0 }); await runtime.settled(); expect(days.calendarItems()).toEqual(before); expect(days.calendarState()).toEqual(state);
});

it("imports calendar meetings when source collection fails and starts only once per request", async () => {
  vi.spyOn(collector, "collectSources").mockRejectedValue(new Error("Mail offline"));
  const read = vi.spyOn(reader, "readCalendar").mockResolvedValue({ events: [normalizeCalendarEvent(event())!], readCount: 1 });
  const { f, days } = await setup(); await f.harness.behavior.setSettings({ calendarMeetings: true });
  const start = syncStartSchema.parse({ requestId: randomUUID(), since: null, request: f.startInput("unused", 0).request });
  await f.harness.behavior.callRpc("syncStart", start); await f.harness.behavior.callRpc("syncStart", start);
  await vi.waitFor(() => expect(days.calendarState().status).toBe("complete"));
  expect(read).toHaveBeenCalledOnce(); expect(days.calendarItems()).toHaveLength(1); expect(f.repo.list().total).toBe(0);
});

it("stops the calendar started by a cancelled update check", async () => {
  vi.spyOn(collector, "collectSources").mockImplementation(async (_run, _tasks, options) => new Promise((_, reject) => options?.signal?.addEventListener("abort", () => reject(new Error("cancelled")), { once: true })));
  let signal!: AbortSignal;
  vi.spyOn(reader, "readCalendar").mockImplementation(async input => new Promise((_, reject) => { signal = input.signal; signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true }); }));
  const { f, days } = await setup(); await f.harness.behavior.setSettings({ calendarMeetings: true });
  const run = await f.harness.behavior.callRpc("syncStart", { requestId: randomUUID(), since: null, request: f.startInput("unused", 0).request }) as SyncRun;
  await vi.waitFor(() => expect(days.calendarState().status).toBe("running"));
  await f.harness.behavior.callRpc("syncCancel", { runId: run.id });
  await vi.waitFor(() => expect(days.calendarState().status).toBe("idle")); expect(signal.aborted).toBe(true);
});
