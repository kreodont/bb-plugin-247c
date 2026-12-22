// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { CapturedPluginApp, RenderedSlot } from "@get-bb/plugin-sdk/testing/app";
import { emptyUpdaterHealth } from "./updater-health.js";
import { updateStatus, UpdaterHealthBanner } from "./updater-health-ui.js";
import { withCalendarHealth } from "./calendar-health.js";
import { coverageHealth } from "./source-coverage-health.js";

it("gives the header the last check, and the reason when something is wrong", () => {
  const at = (value: string) => Date.parse(value), now = at("2026-12-22T14:20:00Z");
  const data = { ...emptyUpdaterHealth(now), configured: true, timeZone: "Europe/Athens", lastSuccessAt: at("2026-12-22T14:03:00Z"), nextRunAt: at("2026-12-22T15:00:00Z") };
  expect(updateStatus({ data: null, error: null }, now)).toBeUndefined();
  expect(updateStatus({ data, error: null }, now)).toEqual({ when: "16:03", detail: "Last check 22 Dec, 16:03. Next 22 Dec, 17:00", tone: "ok", running: false });
  // An older check shows its date, so yesterday's time is never read as today's.
  expect(updateStatus({ data: { ...data, lastSuccessAt: at("2026-12-21T20:00:00Z") }, error: null }, now)!.when).toBe("21 Dec");
  expect(updateStatus({ data: { ...data, running: true }, error: null }, now)).toMatchObject({ when: "16:03", running: true, tone: "ok" });
  expect(updateStatus({ data: { ...data, status: "failed", alert: true, title: "Source checks failed" }, error: null }, now)).toMatchObject({ when: "16:03", tone: "failed", detail: expect.stringContaining("Source checks failed. Last check") });
  expect(updateStatus({ data: { ...data, status: "partial", alert: true, title: "Some records were skipped" }, error: null }, now)!.tone).toBe("partial");
  expect(updateStatus({ data: null, error: "Unable to read updater status." }, now)).toMatchObject({ when: null, tone: "failed" });
});

it("shows calendar failures in the banner, sidebar and notification even with no source updater configured", async () => {
  const state = withCalendarHealth({ ...emptyUpdaterHealth(0), timeZone: "Europe/Athens" }, { status: "error", startedAt: "2026-11-05T15:00:00Z",
    completedAt: "2026-11-05T14:02:00Z", message: "Outlook returned a series", events: 24, from: "2026-11-02", through: "2026-11-12" }, true);
  const banner = renderSlot({ component: UpdaterHealthBanner }, {}, { rpc: { updaterHealth: () => state } }); mounts.push(banner);
  await banner.findByLabelText("Calendar sync error");
  expect(banner.getByText("Outlook returned a series")).toBeTruthy();
  expect(banner.getByText(/Last successful calendar sync:/).textContent).toContain("16:02");
  banner.lifecycle.unmount();
  const badge = renderSlot({ component: app.navPanels[0].experimental_sidebarAccessory! }, {}, { rpc: {
    updaterHealth: () => state, list: () => ({ total: 1, pendingTotal: 0 }), day: () => ({ totals: { reportedMinutes: 0 }, date: "2026-11-05", timeZone: "Europe/Athens" }),
  } }); mounts.push(badge);
  await badge.findByRole("button", { name: "Work calendar needs attention" });
  badge.lifecycle.unmount();
  const overlay = renderSlot(app.appOverlays.find(row => row.id === "updater-health-notification")!, {}, { rpc: { updaterHealth: () => state } }); mounts.push(overlay);
  await overlay.findByRole("alert");
  expect(overlay.getByText(/Meetings and day totals/)).toBeTruthy();
  // Sources show the calendar status and the button that checks it again.
  fireEvent.click(overlay.getByRole("button", { name: "Open updates" }));
  expect(overlay.inspection.navigateCalls).toEqual([{ method: "toPluginPanel", path: "desk", options: { subPath: "updates" } }]);
});

it("distinguishes source activity from a calendar retry and removes the warning after recovery", async () => {
  const source = { ...emptyUpdaterHealth(0), configured: true, running: true };
  let state = withCalendarHealth(source, { status: "error", startedAt: "2026-11-05T15:00:00Z",
    completedAt: "2026-11-05T14:02:00Z", message: "fetch failed", lastError: "fetch failed", events: 24, from: "2026-11-02", through: "2026-11-12" }, true);
  const slot = renderSlot({ component: UpdaterHealthBanner }, {}, { rpc: { updaterHealth: () => state } }); mounts.push(slot);
  await slot.findByText("The overall source check is running. Calendar status is shown above.");
  expect(slot.queryByText(/Retry in progress/)).toBeNull();
  expect(slot.queryByText(/A new check is running/)).toBeNull();
  state = withCalendarHealth(source, { ...state.calendar!, status: "running" }, true);
  await slot.behavior.emitRealtime("desk-changed", {});
  await slot.findByText(/Retry in progress/);
  state = withCalendarHealth(source, { ...state.calendar!, status: "complete", message: null, lastError: null, errorSince: null }, true);
  await slot.behavior.emitRealtime("desk-changed", {});
  await waitFor(() => expect(slot.queryByRole("alert")).toBeNull());
});

let app: CapturedPluginApp;
const mounts: RenderedSlot[] = [];
beforeAll(async () => { app = await loadPluginApp(() => import("./app.js")); }, 60000);
afterEach(() => { mounts.splice(0).forEach(m => m.lifecycle.unmount()); localStorage.clear(); });
const warning = { ...emptyUpdaterHealth(0), configured: true, status: "paused" as const, alert: true,
  title: "Source updater is paused", detail: "Paused after three failed runs", incidentId: "incident_one", lastSuccessAt: Date.parse("2026-09-23T09:06:00Z") };

it("shows fresh collection gaps in yellow and old gaps in the sidebar and global notification", async () => {
  const { UpdaterHealthBadge, UpdaterHealthNotification } = await import("./updater-health-ui.js");
  const coverage = { source: "teams" as const, status: "partial" as const, collectedAt: "2026-11-20T13:00:00Z",
    fullyCheckedThrough: "2026-11-20T12:00:00Z", since: "2026-11-20T11:55:00Z", savedRecords: 11,
    gaps: ["Channel reply could not be read."], chatScan: { checked: 151, available: 151, excluded: 1, pendingMessages: 1 } };
  let state = coverageHealth({ ...warning, sourceCoverage: [coverage] })!;
  const slot = renderSlot({ component: () => <><UpdaterHealthBanner /><UpdaterHealthBadge /><UpdaterHealthNotification /></> }, {},
    { rpc: { updaterHealth: () => state } }); mounts.push(slot);
  expect((await slot.findByRole("status", { name: "Source updater status" })).className).toContain("border-amber-");
  expect(slot.getByRole("button", { name: state.title }).className).toContain("bg-amber-");
  expect(slot.queryByRole("alert")).toBeNull();
  state = coverageHealth({ ...warning, sourceCoverage: [{ ...coverage, fullyCheckedThrough: "2026-11-18T08:00:00Z" }] })!;
  await slot.behavior.emitRealtime("updater-health-changed", {});
  expect((await slot.findByRole("alert", { name: "Source updater status" })).className).toContain("border-destructive");
  expect((await slot.findByRole("alert", { name: "247C updater notification" })).textContent).toContain("Channel reply could not be read");
  expect(slot.getByRole("button", { name: state.title }).textContent).toBe("!");
  fireEvent.click(slot.getByRole("button", { name: "Dismiss notification" }));
  state = { ...state, lastSuccessAt: Date.now() };
  await slot.behavior.emitRealtime("updater-health-changed", {});
  expect(slot.queryByRole("alert", { name: "247C updater notification" })).toBeNull();
  expect(slot.getByRole("alert", { name: "Source updater status" })).toBeTruthy();
});

it("keeps collection gaps visible alongside an analysis failure", async () => {
  const state = { ...warning, sourceCoverage: [{ source: "teams" as const, status: "partial" as const,
    collectedAt: "2026-11-20T13:00:00Z", fullyCheckedThrough: "2026-11-18T08:00:00Z", since: "2026-11-18T07:55:00Z",
    savedRecords: 11, gaps: ["Channel reply could not be read."] }] };
  const slot = renderSlot({ component: UpdaterHealthBanner }, {}, { rpc: { updaterHealth: () => state } }); mounts.push(slot);
  const banner = await slot.findByRole("alert", { name: "Source updater status" });
  expect(banner.textContent).toContain("Paused after three failed runs");
  expect(banner.textContent).toContain("Channel reply could not be read");
});

it("distinguishes a saved submission from import and exposes the retained rejection", async () => {
  const state = { ...warning, analysisThreads: [{ threadId: "analysis", title: "Saved analysis", state: "ready",
    startedAt: 1, model: "model", reasoningLevel: "medium", error: "Unknown passage r9.p1", hasSavedAttempt: true }] };
  const slot = renderSlot({ component: UpdaterHealthBanner }, {}, { rpc: {
    updaterHealth: () => state,
    scriptAnalysisAttempt: () => ({ id: "attempt", at: 1, format: "references-v1", valid: false,
      error: "Unknown passage r9.p1", payload: { suggestions: [], skipped: [] } }),
  } }); mounts.push(slot);
  await slot.findAllByText(/Saved; import pending/);
  expect(slot.queryByText("Imported")).toBeNull();
  fireEvent.click(slot.getByText(/Analysis history/));
  fireEvent.click(slot.getByRole("button", { name: "View saved submission" }));
  await slot.findByLabelText("Saved analysis submission");
  expect(slot.getByLabelText("Saved analysis submission").textContent).toContain("Unknown passage r9.p1");
});

it("shows a notification outside the 247C panel, dismisses only that incident and alerts again after recovery", async () => {
  let state = warning;
  const overlay = app.appOverlays.find(row => row.id === "updater-health-notification")!;
  const slot = renderSlot(overlay, {}, { rpc: { updaterHealth: () => state } }); mounts.push(slot);
  await slot.findByRole("alert", { name: "247C updater notification" });
  expect(slot.getByText(/An empty task list/)).toBeTruthy();
  fireEvent.click(slot.getByRole("button", { name: "Dismiss notification" }));
  expect(slot.queryByRole("alert")).toBeNull();
  await slot.behavior.emitRealtime("updater-health-changed", {});
  expect(slot.queryByRole("alert")).toBeNull();
  state = { ...warning, alert: false };
  await slot.behavior.emitRealtime("updater-health-changed", {});
  await waitFor(() => expect(localStorage.getItem("247c:updater-dismissed-incident")).toBeNull());
  state = { ...warning, incidentId: "incident_two" };
  await slot.behavior.emitRealtime("updater-health-changed", {});
  fireEvent.click(await slot.findByRole("button", { name: "Open updates" }));
  expect(slot.inspection.navigateCalls).toContainEqual({ method: "toPluginPanel", path: "desk", options: { subPath: "updates" } });
});

it("prioritizes the warning badge and opens update status without hiding the proposal counter", async () => {
  const component = app.navPanels[0].experimental_sidebarAccessory!;
  const slot = renderSlot({ component }, {}, { rpc: {
    updaterHealth: () => warning, list: () => ({ total: 3, pendingTotal: 2 }),
    day: () => ({ totals: { reportedMinutes: 0 }, date: "2026-09-24", timeZone: "UTC" }),
  } }); mounts.push(slot);
  const alert = await slot.findByRole("button", { name: "Source updater is paused" });
  expect(slot.getByRole("button", { name: "Waiting for your decision: 2" })).toBeTruthy();
  fireEvent.click(alert);
  expect(slot.inspection.navigateCalls).toContainEqual({ method: "toPluginPanel", path: "desk", options: { subPath: "updates" } });
});

it("keeps the panel warning visible after the popup was dismissed", async () => {
  localStorage.setItem("247c:updater-dismissed-incident", warning.incidentId!);
  const f = await import("./test-support.js").then(module => module.fixture());
  try {
    const { rpcContract } = await import("./contracts.js");
    const rpc = Object.fromEntries(Object.keys(rpcContract).map(name => [name, (input: unknown) => f.harness.behavior.callRpc(name, input)]));
    rpc.updaterHealth = async () => warning;
    const slot = renderSlot(app.navPanels[0], { subPath: "tasks" }, { rpc }); mounts.push(slot);
    const row = await slot.findByRole("listitem", { name: "Source updater status" });
    expect(row.textContent).toContain("Source updater is paused");
    expect(row.querySelector("[role=alert]")?.textContent).toContain("Paused after three failed runs");
    // With missing sources, an empty list must not claim that nothing is waiting.
    expect(slot.queryByText("Nothing needs you right now.")).toBeNull();
    fireEvent.click(slot.getByRole("button", { name: "Details" }));
    expect(slot.inspection.navigateCalls).toEqual([{ method: "toPluginPanel", path: "desk", options: { subPath: "updates" } }]);
    slot.lifecycle.unmount();
    const sources = renderSlot(app.navPanels[0], { subPath: "updates" }, { rpc }); mounts.push(sources);
    const banner = await sources.findByRole("alert", { name: "Source updater status" });
    expect(banner.textContent).toContain("Last successful run:");
  } finally { await f.harness.lifecycle.dispose(); }
});

it("shows collector coverage instead of stale analysis batch dates and counters", async () => {
  const f = await import("./test-support.js").then(module => module.fixture());
  try {
    const { rpcContract } = await import("./contracts.js");
    const rpc = Object.fromEntries(Object.keys(rpcContract).map(name => [name, (input: unknown) => f.harness.behavior.callRpc(name, input)]));
    const collectedAt = "2026-09-28T10:00:00Z", since = "2026-09-13T09:15:00Z";
    rpc.updaterHealth = async () => ({ ...warning, sourceCoverage: [
      { source: "outlook", collectedAt, since, fullyCheckedThrough: collectedAt, status: "complete", savedRecords: 29, gaps: [] },
      { source: "teams", collectedAt, since, fullyCheckedThrough: null, status: "partial", savedRecords: 217, gaps: ["Source response truncated"], scannedChats: 17, discoveredChats: 135 },
    ] });
    rpc.syncState = async () => ({ pending: 0, candidates: [], checkpoints: { outlook: "2026-09-14T09:30:00Z" }, nextSince: { outlook: since, teams: since }, runs: [{
      id: "old-batch", status: "partial", startedAt: "2026-09-28T09:00:00Z", until: "2026-09-28T09:00:00Z", suggestions: 0,
      ranges: { outlook: { since }, teams: { since } }, reports: [{ source: "outlook", status: "partial", detail: "Old batch report", scanned: 0, threadsRead: 0 }],
    }] });
    const slot = renderSlot(app.navPanels[0], { subPath: "updates" }, { rpc }); mounts.push(slot);
    const outlook = await slot.findByRole("region", { name: "Outlook collection coverage" });
    expect(outlook.textContent).toContain("Collection complete");
    expect(outlook.textContent).toContain("Saved records: 29");
    expect(outlook.textContent).not.toContain("14 Sept");
    const teams = await slot.findByRole("region", { name: "Teams collection coverage" });
    expect(teams.textContent).toContain("Full coverage not confirmed");
    expect(teams.textContent).toContain("13 Sept");
    expect(teams.textContent).toContain("28 Sept");
    expect(teams.textContent).toContain("Chats checked: 17 of 135");
    expect(teams.textContent).toContain("Source response truncated");
    expect(slot.queryByText("Old batch report")).toBeNull();
    expect(slot.queryByText(/Unchecked since/)).toBeNull();
  } finally { await f.harness.lifecycle.dispose(); }
});

it("runs the configured updater from Updates without opening the built-in source composer", async () => {
  const f = await import("./test-support.js").then(module => module.fixture());
  try {
    const { rpcContract } = await import("./contracts.js");
    const rpc = Object.fromEntries(Object.keys(rpcContract).map(name => [name, (input: unknown) => f.harness.behavior.callRpc(name, input)]));
    rpc.updaterHealth = async () => ({ ...warning, status: "attention", running: false });
    let started = 0;
    rpc.updaterStart = async () => { started++; return { runId: "manual-source-check", status: "running", alreadyRunning: false }; };
    rpc.syncStart = async () => { throw new Error("Built-in sources must not run"); };
    const slot = renderSlot(app.navPanels[0], { subPath: "updates" }, { rpc }); mounts.push(slot);
    const button = await slot.findByRole("button", { name: "Check for updates" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await slot.findByText("The configured source check has been started. Collection and analysis progress appear in updater status.");
    expect(started).toBe(1);
    expect(slot.queryByRole("heading", { name: "Start check" })).toBeNull();
  } finally { await f.harness.lifecycle.dispose(); }
});

it("keeps native quick/custom checks available while showing a native partial-check warning", async () => {
  const f = await import("./test-support.js").then(module => module.fixture());
  try {
    const { rpcContract } = await import("./contracts.js");
    const rpc = Object.fromEntries(Object.keys(rpcContract).map(name => [name, (input: unknown) => f.harness.behavior.callRpc(name, input)]));
    rpc.updaterHealth = async () => ({ ...warning, mode: "native", status: "attention", title: "Source check is incomplete", detail: "Slack: thread_not_found" });
    let started = 0;
    rpc.updaterStart = async () => { throw new Error("External automation must not run"); };
    rpc.syncQuickStart = async () => { started++; return { alreadyRunning: false, run: { status: "starting", error: null } }; };
    const slot = renderSlot(app.navPanels[0], { subPath: "updates" }, { rpc }); mounts.push(slot);
    expect((await slot.findByRole("alert", { name: "Source updater status" })).textContent).toContain("Slack: thread_not_found");
    expect(await slot.findByRole("button", { name: "Custom check…" })).toBeTruthy();
    const button = await slot.findByRole("button", { name: "Check for updates" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await slot.findByText("Check started. Progress is shown below.");
    expect(started).toBe(1);
  } finally { await f.harness.lifecycle.dispose(); }
});

it("links the latest analysis and history without taking focus when status changes", async () => {
  const { UpdaterHealthBanner } = await import("./updater-health-ui.js");
  const state = { ...warning, alert: false, analysisThreads: [
    { threadId: "thread_latest", title: "247C · Updates · 16 Oct 2026, 11:00:00", state: "analyzing", startedAt: 1, model: "test-model", reasoningLevel: "medium", error: null },
    { threadId: "thread_previous", title: "247C · Updates · 16 Oct 2026, 10:00:00", state: "imported", startedAt: 0, model: "test-model", reasoningLevel: "medium", error: null },
  ] };
  const slot = renderSlot({ component: () => <UpdaterHealthBanner /> }, {}, { rpc: { updaterHealth: () => state } }); mounts.push(slot);
  const latest = await slot.findByRole("button", { name: "Analysis conversation" });
  await slot.behavior.emitRealtime("updater-health-changed", {});
  expect(slot.inspection.navigateCalls).toHaveLength(0);
  fireEvent.click(latest);
  expect(slot.inspection.navigateCalls).toEqual([{ method: "toThread", threadId: "thread_latest" }]);
  fireEvent.click(slot.getByText("Analysis history · 2"));
  fireEvent.click(slot.getByRole("button", { name: state.analysisThreads[1].title }));
  expect(slot.inspection.navigateCalls).toContainEqual({ method: "toThread", threadId: "thread_previous" });
});

it("shows a queued analysis as a yellow status without the urgent badge or popup", async () => {
  const { UpdaterHealthBanner, UpdaterHealthBadge, UpdaterHealthNotification } = await import("./updater-health-ui.js");
  const state = { ...warning, status: "waiting" as const, title: "Source updates are waiting for analysis", pendingRecords: 15 };
  const slot = renderSlot({ component: () => <><UpdaterHealthBanner /><UpdaterHealthBadge /><UpdaterHealthNotification /></> }, {},
    { rpc: { updaterHealth: () => state } }); mounts.push(slot);
  const banner = await slot.findByRole("status", { name: "Source updater status" });
  expect(banner.className).toContain("border-amber-");
  expect(banner.className).not.toContain("destructive");
  expect(banner.textContent).toContain("Records awaiting analysis: 15");
  expect(slot.queryByRole("alert")).toBeNull();
  expect(slot.queryByRole("button", { name: state.title })).toBeNull();
});

it("keeps an import failure red even when records are also queued", async () => {
  const { UpdaterHealthBanner, UpdaterHealthBadge } = await import("./updater-health-ui.js");
  const state = { ...warning, status: "attention" as const, title: "Source updates need attention", pendingRecords: 15, attentionBatches: 1 };
  const slot = renderSlot({ component: () => <><UpdaterHealthBanner /><UpdaterHealthBadge /></> }, {},
    { rpc: { updaterHealth: () => state } }); mounts.push(slot);
  const banner = await slot.findByRole("alert", { name: "Source updater status" });
  expect(banner.className).toContain("border-destructive");
  expect(slot.getByRole("button", { name: state.title }).textContent).toBe("!");
});

it("keeps missed scheduled checks visible in the sidebar and notification even with a future run scheduled", async () => {
  const { UpdaterHealthBadge, UpdaterHealthNotification } = await import("./updater-health-ui.js");
  const state = { ...warning, status: "overdue" as const, title: "Scheduled source check is overdue",
    nextRunAt: Date.parse("2026-11-09T15:00:00Z"), timeZone: "Europe/Athens" };
  const slot = renderSlot({ component: () => <><UpdaterHealthBanner /><UpdaterHealthBadge /><UpdaterHealthNotification /></> }, {},
    { rpc: { updaterHealth: () => state } }); mounts.push(slot);
  const banner = await slot.findByRole("alert", { name: "Source updater status" });
  expect(banner.className).toContain("border-destructive");
  expect(banner.textContent).toContain("Next scheduled run: 9 Nov, 17:00");
  expect(slot.getByRole("button", { name: state.title })).toBeTruthy();
  await slot.findByRole("alert", { name: "247C updater notification" });
  fireEvent.click(slot.getByRole("button", { name: "Dismiss notification" }));
  expect(slot.queryByRole("alert", { name: "247C updater notification" })).toBeNull();
  expect(slot.getByRole("button", { name: state.title })).toBeTruthy();
  expect(slot.getByRole("alert", { name: "Source updater status" })).toBeTruthy();
});

it.each([
  { running: true, nextRunAt: 1000, calendarAlert: false },
  { running: false, nextRunAt: null, calendarAlert: false },
  { running: false, nextRunAt: 1000, calendarAlert: true },
])("keeps overdue runs requiring attention red: %j", async patch => {
  const { UpdaterHealthBadge } = await import("./updater-health-ui.js");
  const state = { ...warning, status: "overdue" as const, ...patch };
  const slot = renderSlot({ component: () => <><UpdaterHealthBanner /><UpdaterHealthBadge /></> }, {},
    { rpc: { updaterHealth: () => state } }); mounts.push(slot);
  const banner = await slot.findByRole("alert", { name: "Source updater status" });
  expect(banner.className).toContain("border-destructive");
  expect(slot.getByRole("button", { name: state.title }).textContent).toBe("!");
});

it("hides only the sidebar warning for routine boundary deferrals while retaining collection details", async () => {
  const { UpdaterHealthBadge } = await import("./updater-health-ui.js");
  const row = { source: "clickup" as const, status: "partial" as const,
    collectedAt: "2026-12-01T08:00:00Z", since: "2026-12-01T07:12:00Z", fullyCheckedThrough: "2026-12-01T07:17:00Z",
    savedRecords: 1, gaps: ["Task example: updated after the collection boundary; deferred to the next run."] };
  let state = coverageHealth({ ...warning, nextRunAt: 1, sourceCoverage: [row] })!;
  const slot = renderSlot({ component: () => <><UpdaterHealthBanner /><UpdaterHealthBadge /></> }, {},
    { rpc: { updaterHealth: () => state } }); mounts.push(slot);
  await slot.findByRole("status", { name: "Source updater status" });
  expect(slot.queryByRole("button", { name: state.title })).toBeNull();
  expect(slot.getByText(/updated after the collection boundary/)).toBeTruthy();
  state = coverageHealth({ ...warning, nextRunAt: 1, sourceCoverage: [{ ...row, gaps: [...row.gaps, "Task other: access denied."] }] })!;
  await slot.behavior.emitRealtime("updater-health-changed", {});
  expect((await slot.findByRole("button", { name: state.title })).textContent).toBe("!");
});
