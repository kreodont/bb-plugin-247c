// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { randomUUID } from "node:crypto";
import { loadPluginApp, renderSlot, type CapturedPluginApp, type RenderedSlot } from "@get-bb/plugin-sdk/testing/app";
import { fixture } from "./test-support.js";
import { rpcContract } from "./contracts.js";
import { TaskSearch } from "./search-index.js";
import { noteExcerpt, prepareSearch } from "./search-ui.js";
let app: CapturedPluginApp;
const hosts: Awaited<ReturnType<typeof fixture>>[] = [], mounts: RenderedSlot[] = [];
beforeAll(async () => { app = await loadPluginApp(() => import("./app.js")); }, 60000);
afterEach(async () => { mounts.splice(0).forEach(m => m.lifecycle.unmount()); for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); prepareSearch(""); });
async function setup(path = "search/thread/thr_origin") {
  const f = await fixture(); hosts.push(f);
  const rpc = Object.fromEntries(Object.keys(rpcContract).map(name => [name, (input: unknown) => f.harness.behavior.callRpc(name, input)]));
  const slot = renderSlot(app.navPanels[0], { subPath: path }, { rpc }); mounts.push(slot);
  return { f, slot };
}
it("finds old conversation text, highlights safely and opens the exact message", async () => {
  prepareSearch("Malachite");
  const { f, slot } = await setup();
  const task = await f.create(), session = await f.start(task.id, task.revision);
  f.message(session.workerThreadId!, "assistant", 'Malachite <img src=x onerror="danger()">');
  const index = new TaskSearch(f.repo, f.bb, () => {}); await index.refresh(new AbortController().signal);
  await slot.behavior.emitRealtime("search-changed", {});
  const mentioned = within(await slot.findByRole("region", { name: "Mentioned in" }));
  expect(slot.container.textContent).toContain('<img src=x onerror="danger()">');
  expect(slot.container.querySelector("img")).toBeNull();
  expect(slot.container.querySelector("mark")?.textContent).toBe("Malachite");
  expect(mentioned.getByRole("button", { name: /^Open message: Assistant/ })).toBeTruthy();
  fireEvent.click(mentioned.getByRole("button", { name: task.title }));
  expect(slot.inspection.navigateCalls).toEqual([{ method: "toPluginPanel", path: "desk", options: { subPath: `${task.id}/thread/thr_origin` } }]);
  fireEvent.click(mentioned.getByRole("button", { name: /^Open message: Assistant/ }));
  expect(slot.inspection.navigateCalls).toContainEqual({ method: "toThread", threadId: session.workerThreadId });
  expect(f.harness.inspection.sdk.callsTo("threads.send")).toHaveLength(0);
});

it("shows each task once, live tasks first, with its mentions folded under it, and finds notes", async () => {
  const { f, slot } = await setup("tasks");
  const live = f.repo.create({ title: "Malachite report", description: "Malachite was requested by Finance.", requestId: randomUUID() });
  const done = f.repo.create({ title: "Malachite export", description: "", requestId: randomUUID() });
  f.repo.status(done.id, "done", done.revision);
  await f.harness.behavior.callRpc("importKnowledge", { requestId: randomUUID(), source: { label: "ExampleCo", hostId: "host_test", rootPath: "/Notes" }, documents: [{ relativePath: "stones.md", title: "Stones", body: "# Stones\n\nHow malachite is recorded.", tags: [] }] });
  const input = await slot.findByRole("searchbox", { name: "Search tasks, chats and notes" });
  fireEvent.change(input, { target: { value: "malachite" } });
  await waitFor(() => expect(slot.inspection.navigateCalls).toEqual([{ method: "toPluginPanel", path: "desk", options: { subPath: "search" } }]));
  expect(JSON.stringify(localStorage)).not.toContain("malachite");
  slot.lifecycle.unmount();
  const rpc = Object.fromEntries(Object.keys(rpcContract).map(name => [name, (value: unknown) => f.harness.behavior.callRpc(name, value)]));
  const page = renderSlot(app.navPanels[0], { subPath: "search" }, { rpc }); mounts.push(page);
  const tasks = within(await page.findByRole("region", { name: "Tasks" }));
  expect(tasks.getAllByRole("listitem", { name: /Malachite/ }).map(row => row.getAttribute("aria-label"))).toEqual(["Malachite report", "Malachite export"]);
  expect(page.queryByRole("region", { name: "Mentioned in" })).toBeNull();
  fireEvent.click(tasks.getByRole("button", { name: /1 mention in chats and history/ }));
  expect(tasks.getByRole("button", { name: /^Open task: Dossier history/ }).textContent).toContain("requested by Finance");
  const note = within(page.getByRole("region", { name: "Notes" }));
  expect(note.getByText("How malachite is recorded.", { exact: false })).toBeTruthy();
  // Arrow keys reach every result, and Enter opens the best one.
  const field = page.getByRole("searchbox"); field.focus();
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(document.activeElement).toBe(tasks.getAllByRole("button", { name: /report/ })[0]);
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  expect(document.activeElement).toBe(field);
  fireEvent.submit(field.closest("form")!);
  expect(page.inspection.navigateCalls).toEqual([{ method: "toPluginPanel", path: "desk", options: { subPath: live.id } }]);
  fireEvent.click(note.getByRole("button", { name: "Stones" }));
  const path = (page.inspection.navigateCalls.at(-1) as { options: { subPath: string } }).options.subPath;
  expect(path).toMatch(/^knowledge\/file:/);
  const opened = renderSlot(app.navPanels[0], { subPath: path }, { rpc }); mounts.push(opened);
  expect(await opened.findByRole("button", { name: "All notes" })).toBeTruthy();
  expect(opened.inspection.rpcCalls).toContainEqual({ method: "knowledge", input: { id: path.slice("knowledge/".length) } });
});

it("quotes the part of a note that matches and drops its metadata", () => {
  expect(noteExcerpt("---\nname: x\n---\n# Title\n\nPlain text", "missing")).toBe("Title Plain text");
  const long = "start ".repeat(100) + "Needle here " + "end ".repeat(100), excerpt = noteExcerpt(long, "needle");
  expect(excerpt).toContain("Needle here"); expect(excerpt.startsWith("… ")).toBe(true); expect(excerpt.endsWith(" …")).toBe(true);
  expect(excerpt.length).toBeLessThan(220);
});

it("shows temporary failures but removes the warning and retry control for a confirmed missing chat", async () => {
  prepareSearch("anything");
  const { f, slot } = await setup();
  const task = await f.create(); await f.start(task.id, task.revision);
  const index = new TaskSearch(f.repo, f.bb, () => {});
  f.harness.inspection.sdk.stub("threads.timeline", () => { throw new Error("Request timed out"); });
  await index.refresh(new AbortController().signal); await slot.behavior.emitRealtime("search-changed", {});
  expect(await slot.findByText(/1 chat could not be read/)).toBeTruthy();
  expect(slot.getByRole("button", { name: "Retry indexing" })).toBeTruthy();
  f.harness.inspection.sdk.stub("threads.timeline", () => { throw new Error("HTTP 404: Thread not found"); });
  index.retry(); await index.refresh(new AbortController().signal); await slot.behavior.emitRealtime("search-changed", {});
  await waitFor(() => expect(slot.queryByText(/could not be read/)).toBeNull());
  expect(slot.queryByRole("button", { name: "Retry indexing" })).toBeNull();
});
