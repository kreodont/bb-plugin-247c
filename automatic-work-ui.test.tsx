// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot, type CapturedPluginApp, type RenderedSlot } from "@get-bb/plugin-sdk/testing/app";
import { fixture } from "./test-support.js";
import { rpcContract, sessionSchema } from "./contracts.js";
let app: CapturedPluginApp;
const mounts: RenderedSlot[] = [], hosts: Awaited<ReturnType<typeof fixture>>[] = [];
beforeAll(async () => { app = await loadPluginApp(() => import("./app.js")); }, 60000);
afterEach(async () => { for (const m of mounts.splice(0)) m.lifecycle.unmount(); for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); });
async function setup() {
  const f = await fixture(); hosts.push(f);
  const rpc = Object.fromEntries(Object.keys(rpcContract).map(name => [name, (input: unknown) => f.harness.behavior.callRpc(name, input)]));
  return { f, rpc };
}
it("enables automatic work from its page and exposes a persistent off switch", async () => {
  const { f, rpc } = await setup(), slot = renderSlot(app.navPanels[0], { subPath: "automatic" }, { rpc }); mounts.push(slot);
  const enable = await slot.findByRole("button", { name: "Turn on" });
  await waitFor(() => expect((enable as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(enable);
  await slot.findByRole("button", { name: "Turn off" });
  expect(await f.harness.behavior.callRpc("automationState", {})).toMatchObject({ enabled: true });
  fireEvent.click(slot.getByRole("button", { name: "Turn off" }));
  await slot.findByRole("button", { name: "Turn on" });
  expect(await f.harness.behavior.callRpc("automationState", {})).toMatchObject({ enabled: false });
});
it.each([false, true])("finishes without time from the worker header and hides the action during review, compact=%s", async isCompactViewport => {
  const { f, rpc } = await setup(), task = await f.create();
  const session = sessionSchema.parse(await f.harness.behavior.callRpc("start", { ...f.startInput(task.id, task.revision), criteria: [] }));
  await f.idle(session.workerThreadId!, "Investigated the issue and saved the local findings.");
  expect(app.threadHeaderActions.some(action => action.id === "pause")).toBe(false);
  const slot = renderSlot(app.threadHeaderActions.find(action => action.id === "finish-without-time")!, { threadId: session.workerThreadId!, projectId: "proj_personal", isCompactViewport }, { rpc }); mounts.push(slot);
  fireEvent.click(await slot.findByRole("button", { name: "Finish without time" }));
  await waitFor(() => expect(f.repo.session(session.id).status).toBe("reviewing"));
  await waitFor(() => expect(slot.queryByRole("button", { name: "Finish without time" })).toBeNull());
  expect(f.repo.session(session.id)).toMatchObject({ finishMode: "resolve", reportedTimeMode: "zero" });
  expect(f.repo.kernel.getTask(task.id).status).toBe("open");
  expect(await f.harness.behavior.callRpc("automationState", {})).toMatchObject({ paused: [] });
  expect(f.repo.db.prepare("SELECT count(*) AS count FROM day_items").get()).toEqual({ count: 0 });
});

it("shows a ready session as waiting for the user to finish", async () => {
  const { f, rpc } = await setup(), task = await f.create();
  await f.harness.behavior.callRpc("automationSet", { enabled: true });
  const session = sessionSchema.parse(await f.harness.behavior.callRpc("start", { ...f.startInput(task.id, task.revision), criteria: [] }));
  f.repo.saveSession({ ...session, automation: { state: "ready", outcome: "done", note: "The work is ready." } });
  const slot = renderSlot(app.navPanels[0], { subPath: "automatic" }, { rpc }); mounts.push(slot);
  await slot.findByText(/Ready for you to finish/);
  expect(slot.queryByText(/^Finishing/)).toBeNull();
  expect(slot.getByText(/Sessions stay open until you choose Finish session or Finish without time/)).toBeTruthy();
});

it("shows a chat waiting for an answer at the top and lets a stopped one be dismissed for good", async () => {
  const { f, rpc } = await setup();
  await f.harness.behavior.callRpc("automationSet", { enabled: true });
  const start = async (title: string) => {
    const task = f.repo.create({ title, description: "Context", requestId: crypto.randomUUID() });
    return { task, session: sessionSchema.parse(await f.harness.behavior.callRpc("start", { ...f.startInput(task.id, task.revision), criteria: [] })) };
  };
  const answered = await start("Answered request"), stopped = await start("Stopped request");
  f.repo.saveSession({ ...answered.session, automation: { state: "needs_input", note: "The worker has replied." } });
  f.repo.saveSession({ ...stopped.session, status: "blocked", error: "The work chat was archived or deleted.", automation: { state: "needs_input" } });
  f.repo.db.prepare("INSERT INTO automation_state VALUES (?,?)").run(`error:${stopped.session.id}`, JSON.stringify({ message: "The work chat was archived or deleted." }));
  const slot = renderSlot(app.navPanels[0], { subPath: "tasks" }, { rpc }); mounts.push(slot);
  const chat = within(await slot.findByRole("listitem", { name: "Answer in chat: Answered request" }));
  fireEvent.click(chat.getByRole("button", { name: "Open chat" }));
  expect(slot.inspection.navigateCalls).toEqual([{ method: "toThread", threadId: answered.session.workerThreadId }]);
  const row = within(slot.getByRole("listitem", { name: "Stopped chat: Stopped request" }));
  expect(row.queryByRole("button", { name: "Retry" })).toBeNull();
  fireEvent.click(row.getByRole("button", { name: "Dismiss" }));
  // The task itself returns to the list of open tasks.
  await slot.findByRole("listitem", { name: "Stopped request" });
  expect(slot.queryByRole("listitem", { name: "Stopped chat: Stopped request" })).toBeNull();
  expect(await f.harness.behavior.callRpc("automationState", {})).toMatchObject({ errors: [] });
});

it("keeps the task list usable when a status request fails", async () => {
  const { f, rpc } = await setup(), task = await f.create();
  const slot = renderSlot(app.navPanels[0], { subPath: "tasks" }, { rpc: { ...rpc, automationState: async () => { throw new Error("Unavailable"); }, proposalInbox: async () => { throw new Error("Too large"); } } }); mounts.push(slot);
  await slot.findByRole("listitem", { name: task.title });
  expect(slot.getByRole("alert").textContent).toContain("Pending decisions could not be loaded. Too large");
  expect(slot.getByRole("alert").textContent).toContain("Automatic work status could not be loaded. Unavailable");
  expect(slot.queryByText("Nothing needs you right now.")).toBeNull();
});
