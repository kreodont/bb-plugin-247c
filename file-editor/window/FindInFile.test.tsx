// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FindInFile } from "./FindInFile.js";
import type { PatchFile } from "../lib/patch.js";

const file: PatchFile = {
  path: "example.ts", kind: "Modified", additions: 1, deletions: 1, startLine: 1,
  binary: false, tooLarge: false, patch: "-one\n+one and ONE\n",
};
const highlights = new Map<string, Set<Range>>();
const body = { current: document.createElement("div") };
const search = () => screen.getByRole<HTMLInputElement>("searchbox");
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const current = () => Array.from(highlights.get("diff-current") ?? [], range => range.toString());

beforeEach(() => {
  vi.stubGlobal("Highlight", class extends Set<Range> {
    constructor(...ranges: Range[]) { super(ranges); }
  });
  vi.stubGlobal("CSS", { ...globalThis.CSS, highlights });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true, value: () => body.current.getBoundingClientRect(),
  });
  const pre = document.createElement("pre");
  pre.textContent = file.patch;
  body.current.replaceChildren(pre);
  document.body.append(body.current);
});
afterEach(() => {
  cleanup();
  body.current.remove();
  highlights.clear();
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  vi.unstubAllGlobals();
});

it("handles only Command-F, including physical F in another layout, and releases shortcuts on unmount", () => {
  const view = render(<FindInFile body={body} file={file} mode="raw" />);
  expect(button("Find in diff").title).toBe("Find in diff (⌘F)");
  expect(button("Find in diff").getAttribute("aria-keyshortcuts")).toBe("Meta+f");
  expect(fireEvent.keyDown(window, { key: "s", code: "KeyS", metaKey: true })).toBe(true);
  for (const extra of [{}, { ctrlKey: true }, { metaKey: true, shiftKey: true }, { metaKey: true, altKey: true }]) {
    expect(fireEvent.keyDown(window, { key: "f", code: "KeyF", ...extra })).toBe(true);
  }
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(fireEvent.keyDown(window, { key: "а", code: "KeyF", metaKey: true })).toBe(false);
  expect(document.activeElement).toBe(search());
  fireEvent.change(search(), { target: { value: "One" } });
  expect(screen.getByRole("status").textContent).toBe("1 of 3");
  fireEvent.keyDown(search(), { key: "f", metaKey: true });
  expect([search().selectionStart, search().selectionEnd]).toEqual([0, 3]);
  view.unmount();
  expect(highlights.size).toBe(0);
  expect(fireEvent.keyDown(window, { key: "f", metaKey: true })).toBe(true);
});

it("wraps in both directions, clears marks on Escape and supports the native menu", () => {
  render(<FindInFile body={body} file={file} mode="raw" />);
  fireEvent(window, new Event("find-in-diff"));
  fireEvent.change(search(), { target: { value: "one" } });
  fireEvent.keyDown(search(), { key: "Enter", shiftKey: true });
  expect(current()).toEqual(["ONE"]);
  fireEvent.keyDown(search(), { key: "Enter" });
  expect(screen.getByRole("status").textContent).toBe("1 of 3");
  fireEvent.click(button("Next match"));
  expect(screen.getByRole("status").textContent).toBe("2 of 3");
  fireEvent.click(button("Previous match"));
  expect(screen.getByRole("status").textContent).toBe("1 of 3");
  fireEvent.keyDown(search(), { key: "Escape" });
  expect(highlights.size).toBe(0);
  expect(document.activeElement).toBe(button("Find in diff"));
  fireEvent.click(button("Find in diff"));
  expect(search().value).toBe("one");
  fireEvent.change(search(), { target: { value: "absent" } });
  expect(screen.getByRole("status").textContent).toBe("No matches");
  expect(button("Next match").disabled).toBe(true);
  expect(highlights.size).toBe(0);
  fireEvent.click(button("Close search"));
  expect(screen.queryByRole("searchbox")).toBeNull();
});

it("keeps the query and searches the active full file version when the patch is unchanged", () => {
  const view = render(<FindInFile body={body} file={file} mode="diff" />);
  fireEvent.keyDown(window, { key: "f", metaKey: true });
  fireEvent.change(search(), { target: { value: "outside" } });
  expect(screen.getByRole("status").textContent).toBe("No matches");
  for (const [mode, text, count] of [["after", "outside outside", 2], ["before", "Outside", 1]] as const) {
    const pre = document.createElement("pre");
    pre.textContent = text;
    body.current.replaceChildren(pre);
    view.rerender(<FindInFile body={body} file={file} mode={mode} />);
    expect(search().value).toBe("outside");
    expect(screen.getByRole("status").textContent).toBe("1 of " + count);
    expect(current()).toEqual([text.split(" ")[0]]);
  }
});

it("searches the selected text and refreshes ranges after file and renderer changes", async () => {
  const view = render(<FindInFile body={body} file={file} mode="raw" />);
  const selected = document.createRange();
  const node = body.current.firstChild!.firstChild!;
  selected.setStart(node, 1);
  selected.setEnd(node, 4);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(selected);
  fireEvent.keyDown(window, { key: "f", metaKey: true });
  expect(search().value).toBe("one");
  fireEvent.keyDown(search(), { key: "Enter" });
  const host = document.createElement("diffs-container");
  body.current.replaceChildren(host);
  const shadow = host.attachShadow({ mode: "open" });
  const line = (html: string) => `<div data-content><div data-line="2" data-line-index="0,0">${html}</div></div>`;
  shadow.innerHTML = line("One");
  view.rerender(<FindInFile body={body} file={{ ...file, path: "second.ts" }} mode="diff" />);
  expect(screen.getByRole("status").textContent).toBe("1 of 1");
  expect(current()).toEqual(["One"]);
  shadow.innerHTML = line("<span>O</span>NE");
  await waitFor(() => expect(current()).toEqual(["ONE"]));
  fireEvent.change(search(), { target: { value: "" } });
  expect(highlights.size).toBe(0);
});
