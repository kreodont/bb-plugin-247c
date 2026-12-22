// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { renderSlot, type RenderedSlot, type RenderSlotOptions } from "@get-bb/plugin-sdk/testing/app";
import { SearchShortcut, searchAction, selectedSearchText } from "./search-shortcut.js";
import { prepareSearch } from "./search-ui.js";
import { NavigationFrame, useNavigationGuard } from "./navigation.js";
import { messageText } from "./thread-find.js";

const mounts: RenderedSlot[] = [];
afterEach(() => {
  mounts.splice(0).forEach(m => m.lifecycle.unmount());
  window.getSelection()?.removeAllRanges();
  prepareSearch(""); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
function mount(component: () => React.JSX.Element | null, options: RenderSlotOptions = {}) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const slot = renderSlot({ component }, {}, options); mounts.push(slot); return slot;
}
function shortcut(target: Element = document.body, shiftKey = false) {
  const event = new KeyboardEvent("keydown", { key: "f", code: "KeyF", metaKey: true, shiftKey, bubbles: true, cancelable: true });
  act(() => { target.dispatchEvent(event); }); return event;
}
function select(node: Node) {
  const range = document.createRange(); range.selectNodeContents(node);
  const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
}
const field = { name: "Search tasks, chats and notes" };
const searchResult = { hits: [], total: 0, nextOffset: null, state: { documents: 0, pending: 0, threads: 0, indexedThreads: 0, unavailableThreads: 0, lastIndexedAt: null } };
const searchRpc = { search: () => searchResult, knowledge: () => ({ entries: [], total: 0, nextOffset: null }) };
const searchPage = () => mount(() => <NavigationFrame subPath="search" goTo={() => {}}><p>All tasks</p></NavigationFrame>, { rpc: searchRpc });

const work = { context: { threadId: "thr_task", projectId: "proj_work" }, settings: { threadProjectId: "proj_work" } };
function message(sequence: number, text: string, role = "assistant", threadId = "thr_task") {
  return { kind: "conversation", role, threadId, messageSeq: sequence, sourceSeqStart: sequence - 1, id: "m" + sequence,
    createdAt: 1000 * sequence, text, ...(role === "user" && { initiator: "user", turnRequest: { status: "accepted" } }) };
}
const page = (rows: unknown[], anchorId?: string) => ({
  rows, timelinePage: { hasOlderRows: !!anchorId, olderCursor: anchorId ? { anchorId, anchorSeq: 20 } : null },
});

it("finds literal text in this chat across older pages, deduplicates messages and reveals without opening global search", async () => {
  const recent = message(42, "Test: ref[1].js <b>safe</b>");
  const old = message(11, "Earlier REF[1].JS discussion", "user");
  const timeline = vi.fn().mockResolvedValueOnce(page([
    recent, message(99, "Other ref[1].js", "assistant", "thr_other"),
    { ...message(93, "Hidden ref[1].js", "user"), initiator: "system" },
    { ...message(95, "Pending ref[1].js", "user"), turnRequest: { status: "pending" } },
    { ...message(96, "Tool ref[1].js"), kind: "work" },
  ], "segment")).mockResolvedValueOnce(page([{ kind: "turn", threadId: "thr_task", children: [old] }, recent]));
  const slot = mount(() => <><SearchShortcut /><div data-thread-window=""><p>ref[1].js</p></div></>, {
    ...work, sdk: { threads: { timeline } },
  });
  const selected = slot.getByText("ref[1].js"); select(selected);
  expect(shortcut(selected).defaultPrevented).toBe(true);
  const input = slot.getByRole("searchbox", { name: "Find in thread" }) as HTMLInputElement;
  expect(input.value).toBe("ref[1].js");
  expect(document.activeElement).toBe(input);
  await slot.findByText("2 messages");
  expect(timeline).toHaveBeenCalledTimes(2);
  expect(timeline.mock.calls[0][0]).toMatchObject({ threadId: "thr_task", deferContent: "false", includeNestedRows: "true" });
  expect(timeline.mock.calls[1][0]).toMatchObject({ threadId: "thr_task", beforeAnchorId: "segment", beforeAnchorSeq: "20" });
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(slot.inspection.rpcCalls).toEqual([]);
  expect(slot.getByText("REF[1].JS").tagName).toBe("MARK");
  expect(slot.getByText(/<b>safe/).querySelector("b")).toBeNull();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(slot.getByText("1 / 2")).toBeTruthy();
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
  fireEvent.click(slot.getByRole("button", { name: "Previous message" }));
  expect(slot.inspection.navigateCalls).toEqual([42, 11, 42, 11].map(messageSeq =>
    ({ method: "toThread", threadId: "thr_task", options: { messageSeq, split: false } })));
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "Пусто" } });
  expect(slot.getByText("No matches")).toBeTruthy();
  expect(timeline).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(slot.queryByRole("searchbox")).toBeNull();
  expect(JSON.stringify(localStorage)).not.toContain("ref[1].js");
});

it("preserves the composer draft, selects a repeated Find and restores focus on Escape", async () => {
  const timeline = vi.fn().mockResolvedValue(page([message(9, "ещё   ОДИН\nпример")]));
  const slot = mount(() => <><SearchShortcut /><textarea defaultValue="One draft" /></>, { ...work, sdk: { threads: { timeline } } });
  const composer = slot.getByRole("textbox") as HTMLTextAreaElement;
  composer.focus(); shortcut(composer);
  const input = slot.getByRole("searchbox") as HTMLInputElement;
  expect(timeline).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "один пример" } });
  await slot.findByText("1 message");
  input.setSelectionRange(4, 4);
  expect(shortcut(input).defaultPrevented).toBe(true);
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(input.value.length);
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(slot.inspection.navigateCalls).toEqual([]);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(composer.value).toBe("One draft");
  expect(document.activeElement).toBe(composer);
});

it("highlights loaded messages and newly rendered rows without changing links, controls or the transcript", async () => {
  const highlights = new Map<string, Set<Range>>();
  vi.stubGlobal("Highlight", Set);
  vi.stubGlobal("CSS", { ...globalThis.CSS, highlights });
  const timeline = vi.fn().mockResolvedValue(page([message(42, "a+b")]));
  const slot = mount(() => <><SearchShortcut /><div data-thread-window="">
    <div data-message-column="assistant"><div data-markdown-preview="">
      <a href="/reference">a+b</a><button type="button">a+b</button><span>aaab</span>
    </div></div>
  </div></>, { ...work, sdk: { threads: { timeline } } });
  const link = slot.getByRole("link");
  shortcut(link);
  const input = slot.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "A+b" } });
  const marked = () => Array.from(highlights.get("c247-thread-match") ?? [], range => range.toString());
  await waitFor(() => expect(marked()).toEqual(["a+b"]));
  const text = document.createTextNode("A+B");
  link.after(text);
  await waitFor(() => expect(marked()).toEqual(["a+b", "A+B"]));
  fireEvent.keyDown(input, { key: "Escape" });
  expect(highlights.size).toBe(0);
  expect(link.outerHTML).toBe('<a href="/reference">a+b</a>');
  expect(text.nodeValue).toBe("A+B");
});

it("finds a selected phrase spanning Markdown, code and a filename link, including nested text nodes", async () => {
  const highlights = new Map<string, Set<Range>>();
  vi.stubGlobal("Highlight", Set);
  vi.stubGlobal("CSS", { ...globalThis.CSS, highlights });
  const source = "## **File**: [src/core_test.go](/changes.diff:21) (version `abc1234`)";
  const timeline = vi.fn().mockResolvedValue(page([message(44, source)]));
  const slot = mount(() => <><SearchShortcut /><div data-thread-window="">
    <div data-message-column="assistant"><div data-markdown-preview="">
      <h2><strong>File</strong>: <code><a href="/reference">src/core_test.go</a></code> (version <code>abc1234</code>)</h2>
    </div></div>
  </div></>, { ...work, sdk: { threads: { timeline } } });
  const heading = slot.getByRole("heading"), original = heading.innerHTML;
  select(heading);
  shortcut(heading);
  const hit = await slot.findByText("File: src/core_test.go (version abc1234)");
  expect(hit.tagName).toBe("MARK");
  await waitFor(() => {
    const ranges = Array.from(highlights.get("c247-thread-match") ?? []);
    expect(ranges.map(range => range.toString())).toEqual([heading.textContent]);
  });
  expect(heading.innerHTML).toBe(original);
  expect(slot.getByRole("search").textContent).not.toContain("/changes.diff");
  expect(slot.inspection.sdkCalls).toHaveLength(1);
});

it("keeps literal code and punctuation while matching formatted lists, tables and quotes", () => {
  expect(messageText("## File: `src/path_test.go`\n\n**What it does.** See [notes](/docs)."))
    .toBe("File: src/path_test.go What it does. See notes.");
  expect(messageText("Use `a < 2 && b > 3` and **a+b**.")).toBe("Use a < 2 && b > 3 and a+b.");
  expect(messageText("```text\n**literal** [link](value)\n```")).toBe("**literal** [link](value)");
  expect(messageText("- First *test*\n- Second `value`\n\n> end")).toBe("First test Second value end");
  expect(messageText("| Column | Next |\n|---|---|\n| `one` | **two** |")).toBe("Column Next one two");
});

it("discards late pages on close and reads the new conversation state on reopening", async () => {
  let finish!: (value: ReturnType<typeof page>) => void;
  const delayed = new Promise<ReturnType<typeof page>>(resolve => { finish = resolve; });
  const timeline = vi.fn().mockReturnValueOnce(delayed).mockResolvedValueOnce(page([message(6, "Fresh message")]));
  const slot = mount(() => <SearchShortcut />, { ...work, sdk: { threads: { timeline } } });
  const start = () => {
    shortcut();
    fireEvent.change(slot.getByRole("searchbox"), { target: { value: "message" } });
  };
  start();
  fireEvent.click(slot.getByRole("button", { name: "Close search" }));
  start();
  await slot.findByText("1 message");
  await act(async () => { finish(page([message(3, "Stale message")], "more")); });
  expect(slot.getByText("Fresh")).toBeTruthy();
  expect(slot.queryByText("Stale")).toBeNull();
  expect(timeline).toHaveBeenCalledTimes(2);
});

it("searches only the focused split and aborts unfinished reads when dismissed", async () => {
  const timeline = vi.fn().mockReturnValue(new Promise<never>(() => {}));
  const rect = { x: 0, y: 0, width: .5, height: 1 };
  const slot = mount(() => <><SearchShortcut /><div data-split-pane-id="worker"><textarea /></div></>, {
    context: { threadId: "thr_personal", projectId: "proj_other" }, sdk: { threads: { timeline } },
    sidebarThreads: { threads: [{ id: "thr_agent", originPluginId: "247c" } as never] },
    sidebarSplitLayout: { panes: [
      { paneId: "other", threadId: "thr_personal", isFocused: false, rect },
      { paneId: "worker", threadId: "thr_agent", isFocused: true, rect: { ...rect, x: .5 } },
    ] },
  });
  shortcut();
  fireEvent.change(slot.getByRole("searchbox"), { target: { value: "query" } });
  const [args] = timeline.mock.calls[0];
  expect(args.threadId).toBe("thr_agent");
  expect(args.signal.aborted).toBe(false);
  fireEvent.pointerDown(slot.getByRole("textbox"));
  expect(args.signal.aborted).toBe(true);
  expect(slot.queryByRole("searchbox")).toBeNull();
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("gives an embedded conversation priority over desk search, including selected text", async () => {
  const goTo = vi.fn(), timeline = vi.fn().mockResolvedValue(page([message(31, "Beta", "assistant", "thr_embedded")]));
  const slot = mount(() => <><SearchShortcut /><NavigationFrame subPath="work" goTo={goTo}>
    <div data-c247-thread-id="thr_embedded"><p>Beta</p></div>
  </NavigationFrame></>, { sdk: { threads: { timeline } } });
  const selected = slot.getByText("Beta"); select(selected);
  shortcut(selected);
  await slot.findByText("1 message");
  expect(goTo).not.toHaveBeenCalled();
  expect(timeline.mock.calls[0][0].threadId).toBe("thr_embedded");
  fireEvent.click(slot.getByRole("button", { name: /Assistant.*Beta/ }));
  expect(slot.inspection.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_embedded", options: { messageSeq: 31, split: false } }]);
  expect(slot.getAllByRole("searchbox")).toEqual([slot.getByRole("searchbox", field)]);
});

it("keeps partial results visibly incomplete on invalid cursors, supports retry and can search all with the current query", async () => {
  const timeline = vi.fn().mockResolvedValueOnce(page([message(2, "visible")], "stuck"))
    .mockResolvedValueOnce(page([], "stuck")).mockResolvedValueOnce(page([message(1, "visible")]));
  const slot = mount(() => <SearchShortcut />, { ...work, sdk: { threads: { timeline } } });
  shortcut();
  const input = slot.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "visible" } });
  await slot.findByRole("alert");
  expect(slot.getByText("1 message")).toBeTruthy();
  fireEvent.click(slot.getByText("Retry"));
  await waitFor(() => expect(slot.queryByRole("alert")).toBeNull());
  expect(timeline).toHaveBeenCalledTimes(3);
  shortcut(input, true);
  expect(slot.queryByRole("searchbox")).toBeNull();
  expect(slot.inspection.navigateCalls).toEqual([{ method: "toPluginPanel", path: "desk", options: { subPath: "search/thread/thr_task" } }]);
  slot.lifecycle.unmount(); mounts.pop();
  const search = searchPage();
  expect((search.getByRole("searchbox", field) as HTMLInputElement).value).toBe("visible");
  await search.findByText(/Nothing found for “visible”/);
  expect(search.inspection.rpcCalls.map(call => call.method).sort()).toEqual(["knowledge", "search", "search"]);
});

it("opens global search with Shift+Command+F from a chat and keeps a return-to-thread route", async () => {
  const slot = mount(() => <><SearchShortcut /><div data-thread-window=""><p>BK-812</p></div></>, {
    context: { threadId: "thr_task", projectId: "proj_work" }, settings: { threadProjectId: "proj_work" },
  });
  const text = slot.getByText("BK-812"); select(text);
  expect(shortcut(text, true).defaultPrevented).toBe(true);
  expect(slot.inspection.navigateCalls).toEqual([{ method: "toPluginPanel", path: "desk", options: { subPath: "search/thread/thr_task" } }]);
  slot.lifecycle.unmount(); mounts.pop();
  const search = searchPage();
  expect((search.getByRole("searchbox", field) as HTMLInputElement).value).toBe("BK-812");
  await waitFor(() => expect(search.inspection.rpcCalls).toContainEqual({ method: "search", input: { query: "BK-812", scope: "all" } }));
  expect(JSON.stringify(localStorage)).not.toContain("BK-812");
});

it("does not capture Find in unrelated chats, and removes its listener on unmount", () => {
  const slot = mount(() => <SearchShortcut />, { context: { threadId: "thr_personal", projectId: "proj_personal" }, settings: { threadProjectId: "proj_work" } });
  expect(shortcut().defaultPrevented).toBe(false);
  expect(shortcut(document.body, true).defaultPrevented).toBe(false);
  expect(slot.inspection.navigateCalls).toEqual([]);
  slot.lifecycle.unmount(); mounts.pop();
  expect(shortcut().defaultPrevented).toBe(false);
});

it.each(["data-app-terminal", "data-app-browser", "data-c247-search-ignore"])("leaves %s Find to its own surface", attribute => {
  const slot = mount(() => <><SearchShortcut /><div {...{ [attribute]: "" }}><input aria-label="Surface input" /></div></>, { context: { threadId: "thr_task", projectId: "proj_work" }, settings: { threadProjectId: "proj_work" } });
  expect(shortcut(slot.getByRole("textbox")).defaultPrevented).toBe(false);
  expect(shortcut(slot.getByRole("textbox"), true).defaultPrevented).toBe(false);
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("preserves editor and modal shortcuts", () => {
  const slot = mount(() => <><SearchShortcut /><div className="monaco-editor"><textarea /></div><div role="dialog" aria-modal="true">Approval</div></>, { context: { threadId: "thr_task", projectId: "proj_work" }, settings: { threadProjectId: "proj_work" } });
  expect(shortcut(slot.getByRole("textbox")).defaultPrevented).toBe(false);
  expect(shortcut().defaultPrevented).toBe(false);
});

it("respects unsaved-edit guards, focuses the field and searches for selected text", async () => {
  const guard = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true), goTo = vi.fn();
  function Content() { useNavigationGuard(guard); return <><p>Review the invoice</p><button type="button">Page action</button></>; }
  prepareSearch("existing query");
  const slot = mount(() => <><SearchShortcut /><NavigationFrame subPath="day/2026-10-02" goTo={goTo}><Content /></NavigationFrame></>, { rpc: searchRpc });
  const input = slot.getByRole("searchbox", field) as HTMLInputElement, action = slot.getByRole("button", { name: "Page action" });
  expect(input.value).toBe("");
  action.focus(); shortcut(action);
  // The previous words come back, ready to edit, even while the page must stay.
  expect(document.activeElement).toBe(input); expect(input.value).toBe("existing query");
  await waitFor(() => expect(guard).toHaveBeenCalledOnce());
  expect(goTo).not.toHaveBeenCalled();
  await waitFor(() => expect((slot.getByRole("button", { name: "System" }) as HTMLButtonElement).disabled).toBe(false));
  action.focus(); shortcut(action);
  await waitFor(() => expect(goTo).toHaveBeenCalledWith("search"));
  const text = slot.getByText("Review the invoice");
  select(text); shortcut(text);
  await waitFor(() => expect(input.value).toBe("Review the invoice"));
  expect(document.activeElement).toBe(input);
  expect(input.selectionStart).toBe(0); expect(input.selectionEnd).toBe(input.value.length);
});

it("uses the focused split's thread rather than another pane's route or project", () => {
  const slot = mount(() => <><SearchShortcut /><div data-split-pane-id="other"><input /></div></>, {
    context: { threadId: "thr_task", projectId: "proj_work" }, settings: { threadProjectId: "proj_work" },
    sidebarSplitLayout: { panes: [
      { paneId: "task", threadId: "thr_task", isFocused: false, rect: { x: 0, y: 0, width: .5, height: 1 } },
      { paneId: "other", threadId: "thr_personal", isFocused: true, rect: { x: .5, y: 0, width: .5, height: 1 } },
    ] },
  });
  expect(shortcut(slot.getByRole("textbox")).defaultPrevented).toBe(false);
  expect(shortcut().defaultPrevented).toBe(false);
  expect(slot.inspection.navigateCalls).toEqual([]);
});

it("supports Russian keyboard layout and Ctrl+F on Windows, preserving other shortcuts", () => {
  expect(searchAction(new KeyboardEvent("keydown", { key: "а", code: "KeyF", metaKey: true }), "MacIntel")).toBe("find");
  expect(searchAction(new KeyboardEvent("keydown", { key: "f", ctrlKey: true }), "Win32")).toBe("find");
  expect(searchAction(new KeyboardEvent("keydown", { key: "f", ctrlKey: true }), "MacIntel")).toBeUndefined();
  expect(searchAction(new KeyboardEvent("keydown", { key: "f", metaKey: true, shiftKey: true }), "MacIntel")).toBe("all");
  expect(searchAction(new KeyboardEvent("keydown", { key: "А", code: "KeyF", ctrlKey: true, shiftKey: true }), "Linux")).toBe("all");
  for (const modifier of ["altKey", "repeat", "isComposing", "ctrlKey"]) {
    expect(searchAction(new KeyboardEvent("keydown", { key: "f", metaKey: true, [modifier]: true }), "MacIntel")).toBeUndefined();
  }
});

it("reads only selected input text, caps the query and never reads password text", () => {
  const input = document.createElement("input"); input.value = "prefix BK-812 suffix"; input.setSelectionRange(7, 13);
  expect(selectedSearchText(input)).toBe("BK-812");
  input.setSelectionRange(0, 0); expect(selectedSearchText(input)).toBeUndefined();
  input.value = "x".repeat(500); input.select(); expect(selectedSearchText(input)).toHaveLength(300);
  input.type = "password"; input.select(); expect(selectedSearchText(input)).toBeUndefined();
});
