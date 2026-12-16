// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderSlot, type RenderedSlot, type RenderSlotOptions } from "@get-bb/plugin-sdk/testing/app";
import { PatchChat, PatchWindowLinks } from "./window-links.js";
import type { PatchReport } from "./contracts.js";

const threadId = "thr_one";
const root = "/data/thread-storage/" + threadId;
function report(name: string, startLine: number, owner = threadId): PatchReport {
  return {
    path: "/data/thread-storage/" + owner + "/" + name, relativePath: name,
    files: [{ path: "src/pkg/core.go", startLine: 1 }, { path: "src/pkg/core_test.go", startLine }],
  };
}
const reports = [report("v-12345678901.diff", 211), report("v-abcde123456.diff", 172), report("early.patch", 110)];
const mounts: RenderedSlot[] = [];
const roots: Element[] = [];
function chat() {
  const box = document.createElement("div");
  box.setAttribute("data-thread-window", "");
  document.body.append(box);
  roots.push(box);
  return box;
}
function mount(options: RenderSlotOptions = {}) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const slot = renderSlot({ component: PatchWindowLinks }, {}, {
    context: { threadId }, rpc: { editorWorkerPatches: () => reports }, ...options,
  });
  mounts.push(slot);
  return slot;
}
afterEach(() => {
  mounts.splice(0).forEach(slot => slot.lifecycle.unmount());
  roots.splice(0).forEach(node => node.remove());
  vi.restoreAllMocks();
  cleanup();
});
const heading = '<h2>File <code>src/pkg/core_test.go</code> (revision <code>abcde123456</code>)</h2>';
const message = (content: string) => '<div data-message-column="assistant">' + content + '</div>';

it("turns an already-rendered code filename into a real per-file link and preserves explicit links, code blocks and user text", async () => {
  const box = chat();
  box.innerHTML = message(heading + '<p>See <code>core.go</code> and <code>testFunction()</code></p>' +
    '<pre><code>core.go</code></pre><a href="/elsewhere"><code>core.go</code></a><button><code>core.go</code></button>') +
    '<div data-message-column=""><code>core.go</code></div><code>core.go</code>';
  const before = box.innerHTML;
  const text = box.textContent;
  const slot = mount({ settings: { patchLinksInWindow: false } });
  const a = await screen.findByRole("link", { name: "src/pkg/core_test.go" });
  expect(a.getAttribute("href")).toBe("file://" + root + "/v-abcde123456.diff#L172");
  expect(box.querySelector("p a")?.getAttribute("href")).toBe("file://" + root + "/v-abcde123456.diff#L1");
  expect(box.querySelectorAll("[data-c247-patch-link]").length).toBe(2);
  expect(box.textContent).toBe(text);
  fireEvent.click(a);
  expect(slot.inspection.navigateCalls).toEqual([{ method: "experimental_openFilePreview", options: {
    target: { kind: "thread-storage", threadId, path: "v-abcde123456.diff" },
    location: { kind: "line", line: 172, column: null },
  } }]);
  slot.lifecycle.unmount();
  mounts.pop();
  expect(box.innerHTML).toBe(before);
});

it("routes a physical click to the standalone window and replays the BB preview once if it declines", async () => {
  const box = chat();
  box.innerHTML = message(heading);
  const add = vi.spyOn(window, "addEventListener");
  const open = vi.fn(async () => ({ opened: false }));
  const slot = mount({ rpc: { editorWorkerPatches: () => reports, editorOpenReview: open } });
  const anchor = await screen.findByRole("link", { name: "src/pkg/core_test.go" });
  const registered = add.mock.calls.find(([name, , capture]) => name === "click" && capture === true)!;
  const event = { isTrusted: true, button: 0, composedPath: () => [anchor],
    preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() };
  (registered[1] as EventListener)(event as unknown as MouseEvent);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith({ path: reports[1].path, threadId, line: 172 }));
  await waitFor(() => expect(slot.inspection.navigateCalls).toHaveLength(1));
});

it("offers the matching revisions when there is no unique answer, then uses the selected header", async () => {
  chat().innerHTML = message('<p><code>pkg/core_test.go</code></p>');
  const open = vi.fn(async () => ({ opened: true }));
  const slot = mount({ rpc: { editorWorkerPatches: () => reports, editorOpenReview: open } });
  fireEvent.click(await screen.findByRole("button", { name: "pkg/core_test.go" }));
  expect(await screen.findByRole("dialog", { name: "Choose a diff" })).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /12345678901\.diff/ }));
  await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith({ path: reports[0].path, threadId, line: 211 }));
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("updates newly mounted rows and late revision labels without duplicating anchors or mutating the message", async () => {
  const box = chat();
  const slot = mount();
  await waitFor(() => expect(slot.inspection.rpcCalls.length).toBe(1));
  box.innerHTML = message('<h2><code>pkg/core_test.go</code> <code id="commit"></code></h2>');
  await screen.findByRole("button", { name: "pkg/core_test.go" });
  box.querySelector("#commit")!.textContent = "12345678901";
  const first = await screen.findByRole("link", { name: "pkg/core_test.go" });
  expect(first.getAttribute("href")).toContain("#L211");
  box.querySelector("#commit")!.firstChild!.nodeValue = "abcde123456";
  await waitFor(() => expect(box.querySelector("a")?.getAttribute("href")).toContain("#L172"));
  box.querySelector("code")!.textContent = "core.go";
  await waitFor(() => expect(box.querySelector("a")?.getAttribute("href")).toMatch(/#L1$/));
  box.innerHTML = message(heading);
  await waitFor(() => expect(box.querySelectorAll("a")).toHaveLength(1));
  expect(slot.inspection.rpcCalls).toHaveLength(1);
});

it("refreshes the saved reports after this worker finishes a turn and leaves unknown files alone", async () => {
  const box = chat();
  box.innerHTML = message('<code>unknown.go</code><code>core.go</code>');
  const read = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([report("two words #1.diff", 8)]);
  const slot = mount({ rpc: { editorWorkerPatches: read } });
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  await slot.behavior.emitRealtime("worker-patches-changed", { threadId: "thr_another" });
  expect(read).toHaveBeenCalledOnce();
  await slot.behavior.emitRealtime("worker-patches-changed", { threadId });
  expect((await screen.findByRole("link")).getAttribute("href")).toContain("/two%20words%20%231.diff#L1");
  expect(box.querySelector("code")!.textContent).toBe("unknown.go");
});

it("isolates split panes and ignores unrelated or ambiguous surfaces", async () => {
  const box = chat();
  const content = message("<code>core_test.go</code>");
  box.innerHTML = '<div data-split-pane-id="a">' + content + '</div><div data-split-pane-id="b">' + content + "</div>" + content;
  const rect = { x: 0, y: 0, width: .5, height: 1 };
  mount({ sidebarSplitLayout: { panes: [
    { paneId: "a", threadId, isFocused: true, rect },
    { paneId: "b", threadId: "thr_two", isFocused: false, rect: { ...rect, x: .5 } },
  ] }, rpc: { editorWorkerPatches: input => (input as { threadId: string }).threadId === threadId ? [reports[1]] : [report("other.diff", 77, "thr_two")] } });
  await waitFor(() => expect(box.querySelectorAll("a")).toHaveLength(2));
  expect(box.querySelector("[data-split-pane-id=a] a")?.getAttribute("href")).toContain("/thr_one/v-abcde123456.diff#L172");
  expect(box.querySelector("[data-split-pane-id=b] a")?.getAttribute("href")).toContain("/thr_two/other.diff#L77");
});

it("keeps the embedded task chat separate from the route's open thread", async () => {
  const slot = renderSlot({ component: () => <div data-thread-window="">
    <PatchWindowLinks />
    <PatchChat threadId="thr_two"><div data-message-column="assistant"><code>core_test.go</code></div></PatchChat>
  </div> }, {}, { context: { threadId }, rpc: {
    editorWorkerPatches: input => (input as { threadId: string }).threadId === threadId ? [reports[1]] : [report("embedded.diff", 51, "thr_two")],
  } });
  mounts.push(slot);
  await act(async () => {});
  expect((await screen.findByRole("link")).getAttribute("href")).toContain("/thr_two/embedded.diff#L51");
});
