// @vitest-environment jsdom

import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const editor = vi.hoisted(() => ({
  getValue: vi.fn(() => "fixture"),
  getPosition: vi.fn(() => ({ lineNumber: 1, column: 1 })),
  setValue: vi.fn(),
  setSelection: vi.fn(),
  revealRangeInCenter: vi.fn(),
  focus: vi.fn(),
  getModel: vi.fn(() => ({
    getLineCount: () => 160,
    getLineMaxColumn: () => 42,
    dispose: vi.fn(),
  })),
  onDidFocusEditorWidget: vi.fn(),
  onDidChangeModelContent: vi.fn(),
  addCommand: vi.fn(),
  updateOptions: vi.fn(),
  dispose: vi.fn(),
}));
const create = vi.hoisted(() => vi.fn(() => editor));
const highlightJson = vi.hoisted(() => vi.fn());
const modified = vi.hoisted(() => ({ onDidFocusEditorWidget: vi.fn(), addCommand: vi.fn() }));
const original = vi.hoisted(() => ({ dispose: vi.fn() }));
const diff = vi.hoisted(() => ({
  getModifiedEditor: () => modified,
  setModel: vi.fn(),
  updateOptions: vi.fn(),
  getLineChanges: vi.fn(),
  onDidUpdateDiff: vi.fn(),
  revealFirstDiff: vi.fn(),
  goToDiff: vi.fn(),
  dispose: vi.fn(),
}));
const createModel = vi.hoisted(() => vi.fn(() => original));
const createDiffEditor = vi.hoisted(() => vi.fn(() => diff));
vi.mock("./lib/monaco-loader.js", () => ({
  loadMonaco: async () => ({
    monaco: {
      editor: { create, createModel, createDiffEditor },
      KeyMod: { CtrlCmd: 1 },
      KeyCode: { KeyS: 2 },
    },
    highlightJson,
  }),
  overflowWidgetsNode: () => document.body,
  setOverflowWidgetsTheme: vi.fn(),
}));
vi.mock("./lib/monaco-theme.js", () => ({
  applyCodeTheme: () => ({ name: "test", base: "vs-dark" }),
  editorBackground: () => "black",
}));

const app = await loadPluginApp(() => import("../app"));
const registration = app.fileOpeners[0]!;
const Component = registration.component;
const base: PluginFileOpenerProps = {
  path: "target.ts",
  source: {
    kind: "workspace",
    environmentId: "env_1",
    projectId: null,
    threadId: null,
  },
  Original: () => <div>native</div>,
};
const file = {
  kind: "text",
  content: "fixture",
  sha256: "hash",
  absolutePath: "/fixture/target.ts",
  relativePath: "target.ts",
};
function mount(
  range: PluginFileOpenerProps["experimental_lineRange"],
  read: () => unknown = () => file,
  write: (input: unknown) => unknown = () => ({ outcome: "written", sha256: "saved" }),
  reveal: (input: unknown) => unknown = () => ({ opened: true }),
  path = base.path,
  tree: () => unknown = () => ({ entries: [], root: "/fixture", truncated: false }),
  editorAssets: () => unknown = () => ({ baseUrl: "/assets", expiresAtMs: 99999 }),
  editorFullFile: (input: unknown) => unknown = () => null,
) {
  return renderSlot(
    registration,
    { ...base, path, experimental_lineRange: range },
    {
      rpc: { editorAssets, editorRead: read, editorFullFile, editorWrite: write, editorReveal: reveal, editorTree: tree },
    },
  );
}
const range = (startLineNumber: number, endLineNumber = startLineNumber) => ({
  startLineNumber,
  endLineNumber,
});

beforeEach(() => { vi.clearAllMocks(); editor.getValue.mockReturnValue("fixture"); });
afterEach(cleanup);

it("attaches highlighting to the opened file and cleans it up on navigation without a save", async () => {
  const close = vi.fn(), write = vi.fn();
  highlightJson.mockReturnValueOnce(close);
  const rule = { file: "jobs.json", field: "state", match: "active", color: "blue", label: "Active" };
  const slot = renderSlot(registration, { ...base, path: "data/jobs.json" }, {
    settings: { jsonHighlights: JSON.stringify([rule, { ...rule, file: "other.json" }]) },
    rpc: {
      editorAssets: () => ({ baseUrl: "/assets", expiresAtMs: 99999 }),
      editorRead: input => ({ ...file, absolutePath: "/fixture/" + (input as { path: string }).path }),
      editorWrite: write,
    },
  });
  await waitFor(() => expect(highlightJson).toHaveBeenCalledWith(editor, [{ ...rule, containers: [""] }]));
  slot.lifecycle.rerender(<Component {...base} />);
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  expect(close).toHaveBeenCalledOnce();
  expect(highlightJson).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
  expect(editor.setValue).not.toHaveBeenCalled();
});

it("keeps JSON files unchanged without local highlighting rules", async () => {
  mount(null, () => ({ ...file, absolutePath: "/fixture/jobs.json" }), undefined, undefined, "jobs.json");
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(highlightJson).not.toHaveBeenCalled();
});

it("displays and copies the full host-native path while retaining relative RPC targets", async () => {
  const absolutePath = "C:\\Work\\clients\\sample.csv";
  const clipboard = vi.fn().mockResolvedValue(undefined), reveal = vi.fn().mockResolvedValue({ opened: true });
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard } });
  try {
    mount(null, () => ({ ...file, absolutePath }), undefined, reveal);
    const copy = await screen.findByRole("button", { name: "Copy file path" });
    await waitFor(() => expect(copy.textContent).toBe(absolutePath));
    fireEvent.click(copy);
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith(absolutePath));
    fireEvent.click(screen.getByRole("button", { name: "Show in folder" }));
    await waitFor(() => expect(reveal).toHaveBeenCalledWith({ path: "target.ts", source: base.source }));
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("shows the current file in its folder without changing the buffer or saving", async () => {
  const write = vi.fn(), reveal = vi.fn().mockResolvedValue({ opened: true });
  const slot = mount(null, () => file, write, reveal);
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("checkbox", { name: "Auto-save" }));
  changeContent("unsaved edits");
  fireEvent.click(screen.getByRole("button", { name: "Show in folder" }));
  await waitFor(() => expect(reveal).toHaveBeenCalledExactlyOnceWith({ path: "target.ts", source: base.source }));
  expect(write).not.toHaveBeenCalled();
  expect(editor.setValue).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  slot.lifecycle.rerender(<Component {...base} path="next.ts" />);
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("button", { name: "Show in folder" }));
  await waitFor(() => expect(reveal).toHaveBeenLastCalledWith({ path: "next.ts", source: base.source }));
});

it("reports an unavailable file manager and lets the user retry", async () => {
  const reveal = vi.fn().mockRejectedValue(new Error("Reconnect the file's machine"));
  mount(null, () => file, undefined, reveal);
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Show in folder" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Reconnect the file's machine"));
  expect(screen.getByRole("button", { name: "Show in folder" })).toHaveProperty("disabled", false);
});

it.each([range(80), range(120, 124)])(
  "selects and reveals the initial target %j after loading",
  async (target) => {
    mount(target);
    await waitFor(() =>
      expect(editor.setSelection).toHaveBeenCalledWith({
        ...target,
        startColumn: 1,
        endColumn: 42,
      }),
    );
    expect(editor.revealRangeInCenter).toHaveBeenCalledWith({
      ...target,
      startColumn: 1,
      endColumn: 42,
    });
  },
);

it.each([null, undefined])(
  "leaves an untargeted initial open alone (%s)",
  async (target) => {
    mount(target);
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(editor.setSelection).not.toHaveBeenCalled();
  },
);

it("navigates changed and repeated targets without recreating the editor", async () => {
  const slot = mount(range(80));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  const target = range(120, 124);
  slot.lifecycle.rerender(
    <Component {...base} experimental_lineRange={target} />,
  );
  await waitFor(() =>
    expect(editor.setSelection).toHaveBeenLastCalledWith({
      ...target,
      startColumn: 1,
      endColumn: 42,
    }),
  );
  editor.setSelection.mockClear();
  slot.lifecycle.rerender(
    <Component {...base} experimental_lineRange={target} />,
  );
  expect(editor.setSelection).not.toHaveBeenCalled();
  slot.lifecycle.rerender(
    <Component {...base} experimental_lineRange={{ ...target }} />,
  );
  expect(editor.setSelection).toHaveBeenCalledOnce();
  slot.lifecycle.rerender(
    <Component {...base} experimental_lineRange={null} />,
  );
  expect(editor.setSelection).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledOnce();
  expect(editor.dispose).not.toHaveBeenCalled();
});

it("uses only the latest target when several arrive before the file loads", async () => {
  let resolveRead = (_value: typeof file) => {};
  const pending = new Promise<typeof file>((resolve) => {
    resolveRead = resolve;
  });
  const slot = mount(range(30), () => pending);
  slot.lifecycle.rerender(
    <Component {...base} experimental_lineRange={range(90)} />,
  );
  slot.lifecycle.rerender(
    <Component {...base} experimental_lineRange={range(140)} />,
  );
  await act(async () => resolveRead(file));
  await waitFor(() => expect(editor.setSelection).toHaveBeenCalledOnce());
  expect(editor.setSelection).toHaveBeenLastCalledWith({
    ...range(140),
    startColumn: 1,
    endColumn: 42,
  });
  expect(create).toHaveBeenCalledOnce();
});

it("clamps a target beyond EOF to the final line", async () => {
  mount(range(200, 220));
  await waitFor(() =>
    expect(editor.setSelection).toHaveBeenCalledWith({
      ...range(160),
      startColumn: 1,
      endColumn: 42,
    }),
  );
});

it("does not create or navigate a disposed loading editor", async () => {
  let resolveRead = (_value: typeof file) => {};
  const pending = new Promise<typeof file>((resolve) => {
    resolveRead = resolve;
  });
  const slot = mount(range(80), () => pending);
  slot.lifecycle.unmount();
  await act(async () => resolveRead(file));
  expect(create).not.toHaveBeenCalled();
  expect(editor.setSelection).not.toHaveBeenCalled();
});

it("does not apply a stale target cleared during loading", async () => {
  let resolveRead = (_value: typeof file) => {};
  const pending = new Promise<typeof file>((resolve) => {
    resolveRead = resolve;
  });
  const slot = mount(range(80), () => pending);
  slot.lifecycle.rerender(
    <Component {...base} experimental_lineRange={null} />,
  );
  await act(async () => resolveRead(file));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(editor.setSelection).not.toHaveBeenCalled();
});


function changeContent(content: string) {
  editor.getValue.mockReturnValue(content);
  act(() => editor.onDidChangeModelContent.mock.calls.at(-1)?.[0]());
}

it("saves from the visible button using the same path and version as the keyboard command", async () => {
  const write = vi.fn(() => ({ outcome: "written", sha256: "saved" }));
  mount(null, () => file, write);
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(screen.getByRole("checkbox", { name: "Auto-save" })).toHaveProperty("checked", true);
  changeContent("clicked save");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(write).toHaveBeenCalledWith({ path: "target.ts", source: base.source, content: "clicked save", expectedSha256: "hash" }));
  await waitFor(() => expect(screen.queryByLabelText("Unsaved changes")).toBeNull());
  changeContent("keyboard save");
  await act(async () => editor.addCommand.mock.calls.at(-1)?.[1]());
  expect(write).toHaveBeenLastCalledWith({ path: "target.ts", source: base.source, content: "keyboard save", expectedSha256: "saved" });
});

it("auto-saves by default, allows opting out, and resets the default for another file", async () => {
  const write = vi.fn(() => ({ outcome: "written", sha256: "saved" }));
  const slot = mount(null, () => file, write);
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  vi.useFakeTimers();
  try {
    expect(screen.getByRole("checkbox", { name: "Auto-save" })).toHaveProperty("checked", true);
    changeContent("automatic save");
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: "automatic save" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Auto-save" }));
    changeContent("manual save only");
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(write).toHaveBeenCalledTimes(1);
    slot.lifecycle.rerender(<Component {...base} path="another.ts" />);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("checkbox", { name: "Auto-save" })).toHaveProperty("checked", true);
  } finally {
    slot.lifecycle.unmount();
    vi.useRealTimers();
  }
});

it("keeps edits made while a reload is pending", async () => {
  let resolveRead!: (value: typeof file) => void;
  const pending = new Promise<typeof file>((resolve) => { resolveRead = resolve; });
  const read = vi.fn().mockResolvedValueOnce(file).mockReturnValueOnce(pending);
  mount(null, read);
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Reload from disk" }));
  changeContent("new typing");
  await act(async () => resolveRead({ ...file, content: "disk version" }));
  expect(editor.setValue).not.toHaveBeenCalled();
  expect(screen.getByText(/You edited the file while it was reloading/)).toBeTruthy();
});

const button = (name: string) => screen.getByRole("button", { name });
const patch = [
  "diff --git a/file.ts b/file.ts", "--- a/file.ts", "+++ b/file.ts", "@@ -1 +1 @@", "-old", "+new",
  "--- /dev/null", "+++ b/other.md", "@@ -0,0 +1,2 @@", "+first", "+second", "",
].join("\n");

it.each(["report.diff", "changes.PATCH"])("opens %s as a navigable read-only review of the patch alone", async path => {
  const write = vi.fn(), read = vi.fn(() => ({ ...file, content: patch }));
  mount(null, read, write, undefined, path);
  expect(await screen.findByText("2 files changed")).toBeTruthy();
  expect(screen.getByText("+3")).toBeTruthy();
  expect(screen.getByTestId("bb-diff").dataset).toMatchObject({ path: "file.ts", view: "unified", showLineNumbers: "true" });
  expect(screen.getByTestId("bb-diff").textContent).not.toContain("other.md");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(button("Split"));
  fireEvent.click(screen.getByRole("checkbox", { name: "Wrap" }));
  fireEvent.click(button("Next file"));
  expect(screen.getByTestId("bb-diff").dataset).toMatchObject({ path: "other.md", view: "split", overflow: "wrap" });
  expect(screen.getByTestId("bb-diff").textContent).toContain("+second");
  expect(button("Next file")).toHaveProperty("disabled", true);
  fireEvent.click(button("Previous file"));
  expect(screen.getByTestId("bb-diff").dataset.path).toBe("file.ts");
  fireEvent.change(screen.getByLabelText("Changed file"), { target: { value: "1" } });
  expect(screen.getByTestId("bb-diff").dataset.path).toBe("other.md");
  expect(read).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
});

it("loads full versions on demand, keeps Wrap and scroll position and returns a repeated link to the diff", async () => {
  const path = "walkthrough.diff", write = vi.fn();
  const full = vi.fn().mockResolvedValueOnce({ before: "old\nlast\n", after: "new\nlast\n" })
    .mockResolvedValueOnce({ after: "first\nsecond\n" });
  const slot = mount(range(1), () => ({ ...file, content: patch }), write, undefined, path, undefined, undefined, full);
  const body = (await screen.findByTestId("bb-diff")).parentElement!;
  fireEvent.scroll(body, { target: { scrollTop: 140 } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Wrap" }));
  expect(full).not.toHaveBeenCalled();
  fireEvent.click(button("Full file"));
  const source = await screen.findByTestId("bb-source-code");
  expect(source.dataset).toMatchObject({ path: "file.ts", overflow: "wrap" });
  expect(source.textContent).toBe("new\nlast\n");
  expect(full).toHaveBeenCalledWith(expect.objectContaining({ path, line: 1, section: patch.slice(0, patch.indexOf("--- /dev/null")) }));
  expect(button("After").getAttribute("aria-pressed")).toBe("true");
  expect(button("Unified").getAttribute("aria-pressed")).toBe("false");
  fireEvent.scroll(source.parentElement!, { target: { scrollTop: 320 } });
  fireEvent.click(button("Before"));
  expect(screen.getByTestId("bb-source-code").textContent).toBe("old\nlast\n");
  fireEvent.click(button("After"));
  expect(screen.getByTestId("bb-source-code").parentElement!.scrollTop).toBe(320);
  fireEvent.click(button("Split"));
  expect(screen.getByTestId("bb-diff").parentElement!.scrollTop).toBe(140);
  fireEvent.click(button("Full file"));
  expect(full).toHaveBeenCalledOnce();
  fireEvent.click(button("Next file"));
  expect((await screen.findByTestId("bb-source-code")).textContent).toBe("first\nsecond\n");
  expect(screen.queryByRole("button", { name: "Before" })).toBeNull();
  expect(full).toHaveBeenCalledTimes(2);
  slot.lifecycle.rerender(<Component {...base} path={path} experimental_lineRange={range(1)} />);
  expect((await screen.findByTestId("bb-diff")).dataset).toMatchObject({ view: "split", path: "file.ts" });
  expect(create).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it("shows only the old side of a deletion and never uses a late response from another file", async () => {
  const content = patch.replace("--- /dev/null\n+++ b/other.md\n@@ -0,0 +1,2 @@\n+first\n+second",
    "--- a/other.md\n+++ /dev/null\n@@ -1 +0,0 @@\n-removed");
  let resolve!: (value: { after: string }) => void;
  const full = vi.fn().mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValueOnce({ before: "removed\n" });
  mount(null, () => ({ ...file, content }), undefined, undefined, "removed.patch", undefined, undefined, full);
  fireEvent.click(await screen.findByRole("button", { name: "Full file" }));
  expect(await screen.findByText("Loading full file…")).toBeTruthy();
  fireEvent.click(button("Next file"));
  expect((await screen.findByTestId("bb-source-code")).textContent).toBe("removed\n");
  await act(async () => { resolve({ after: "wrong file" }); });
  expect(button("Before").getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("button", { name: "After" })).toBeNull();
  expect(screen.getByTestId("bb-source-code").textContent).toBe("removed\n");
});

it("keeps legacy patches usable and renders empty or unusually long files without starting a highlighter", async () => {
  const text = "a".repeat(17_000);
  const full = vi.fn().mockRejectedValueOnce(new Error("Missing")).mockResolvedValueOnce({ after: "" })
    .mockResolvedValueOnce({ after: text });
  mount(null, () => ({ ...file, content: patch }), undefined, undefined, "report.diff", undefined, undefined, full);
  fireEvent.click(await screen.findByRole("button", { name: "Full file" }));
  expect(await screen.findByText(/no matching full file/)).toBeTruthy();
  fireEvent.click(button("Unified"));
  expect(screen.getByTestId("bb-diff").textContent).toContain("+new");
  fireEvent.click(button("Next file"));
  fireEvent.click(button("Full file"));
  expect(await screen.findByText("Empty file")).toBeTruthy();
  fireEvent.click(button("Previous file"));
  expect((await screen.findByText(text)).tagName).toBe("PRE");
  expect(screen.queryByTestId("bb-source-code")).toBeNull();
});

it("keeps identical names distinguishable in the compact selector and links by section", async () => {
  const content = patch.replaceAll("file.ts", "src/a/index.ts").replace("other.md", "src/b/index.ts");
  mount(range(7), () => ({ ...file, content }), undefined, undefined, "folders.diff");
  const picker = await screen.findByLabelText("Changed file") as HTMLSelectElement;
  expect(Array.from(picker.options, item => item.text)).toEqual(["index.ts — src/a", "index.ts — src/b"]);
  expect(picker.title).toBe("src/b/index.ts");
  expect(screen.getByTestId("bb-diff").dataset.path).toBe("src/b/index.ts");
});

it("follows repeated file links in the same tab without losing layout, rereading the file or starting Monaco", async () => {
  const path = "walkthrough.diff";
  const read = vi.fn(() => ({ ...file, content: patch, absolutePath: "/fixture/" + path }));
  const write = vi.fn();
  const slot = mount(range(7), read, write, undefined, path);
  const go = (line: number) => slot.lifecycle.rerender(<Component {...base} path={path} experimental_lineRange={range(line)} />);
  const current = () => screen.getByTestId("bb-diff").dataset;
  await screen.findByText("2 files changed");
  expect(current().path).toBe("other.md");
  fireEvent.click(button("Split"));
  fireEvent.click(screen.getByRole("checkbox", { name: "Wrap" }));
  fireEvent.click(button("Previous file"));
  expect(current().path).toBe("file.ts");
  go(7);
  await waitFor(() => expect(current()).toMatchObject({ path: "other.md", view: "split", overflow: "wrap" }));
  const body = screen.getByTestId("bb-diff").parentElement!;
  body.scrollTop = 90;
  go(7);
  await waitFor(() => expect(body.scrollTop).toBe(0));
  go(1);
  await waitFor(() => expect(current().path).toBe("file.ts"));
  expect(create).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledOnce();
});

it("copies the selected header link, opens Raw at it and keeps unsaved changes when another link arrives", async () => {
  const path = "work.diff";
  const write = vi.fn(), clipboard = vi.fn().mockResolvedValue(undefined);
  const prior = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard } });
  try {
    const slot = mount(null, () => ({ ...file, content: patch, absolutePath: "/folder/with space/" + path }), write, undefined, path);
    await screen.findByText("2 files changed");
    fireEvent.click(button("Next file"));
    fireEvent.click(button("Copy file diff link"));
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith("[other.md](</folder/with space/work.diff:7>)"));
    fireEvent.click(button("Raw"));
    await waitFor(() => expect(editor.setSelection).toHaveBeenCalledWith(expect.objectContaining(range(7))));
    fireEvent.click(screen.getByRole("checkbox", { name: "Auto-save" }));
    changeContent(patch.replace("+second", "+local edit"));
    slot.lifecycle.rerender(<Component {...base} path={path} experimental_lineRange={range(7)} />);
    expect((await screen.findByTestId("bb-diff")).textContent).toContain("+local edit");
    expect(button("Copy file diff link")).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
    slot.lifecycle.rerender(<Component {...base} path={path} experimental_lineRange={range(1, 4)} />);
    await waitFor(() => expect(editor.setSelection).toHaveBeenLastCalledWith(expect.objectContaining(range(1, 4))));
    expect(screen.queryByTestId("bb-diff")).toBeNull();
    expect(create).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
  } finally {
    if (prior) Object.defineProperty(navigator, "clipboard", prior);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("resolves the latest requested file while a patch is still loading", async () => {
  const path = "latest.patch";
  let release!: (value: typeof file) => void;
  const pending = new Promise<typeof file>(resolve => { release = resolve; });
  const slot = mount(range(3), () => pending, undefined, undefined, path);
  slot.lifecycle.rerender(<Component {...base} path={path} experimental_lineRange={range(7)} />);
  await act(async () => release({ ...file, content: patch }));
  expect((await screen.findByTestId("bb-diff")).dataset.path).toBe("other.md");
  expect(create).not.toHaveBeenCalled();
});

it("honors a new file link while the raw editor for a previous target is starting", async () => {
  const path = "slow.diff";
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const assets = vi.fn(async () => { await pending; return { baseUrl: "/assets", expiresAtMs: 99999 }; });
  const slot = mount(range(3), () => ({ ...file, content: patch }), undefined, undefined, path, undefined, assets);
  await waitFor(() => expect(assets).toHaveBeenCalledOnce());
  slot.lifecycle.rerender(<Component {...base} path={path} experimental_lineRange={range(7)} />);
  await act(async () => release());
  expect((await screen.findByTestId("bb-diff")).dataset.path).toBe("other.md");
  expect(editor.setSelection).not.toHaveBeenCalled();
  fireEvent.click(button("Raw"));
  expect(editor.setSelection).toHaveBeenCalledWith(expect.objectContaining(range(7)));
  expect(create).toHaveBeenCalledOnce();
});

it("keeps raw edits on preview and reveals targeted patch lines in the same editor", async () => {
  const path = "draft.diff";
  const write = vi.fn();
  const slot = mount(null, () => ({ ...file, content: patch }), write, undefined, path);
  fireEvent.click(await screen.findByRole("button", { name: "Raw" }));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("checkbox", { name: "Auto-save" }));
  changeContent(patch.replace("+second", "+updated"));
  fireEvent.click(button("Preview"));
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  fireEvent.click(button("Next file"));
  expect(screen.getByTestId("bb-diff").textContent).toContain("+updated");
  slot.lifecycle.rerender(<Component {...base} source={{ ...base.source }} path={path} experimental_lineRange={range(8)} />);
  await waitFor(() => expect(editor.setSelection).toHaveBeenCalledWith(expect.objectContaining(range(8))));
  expect(screen.queryByTestId("bb-diff")).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Auto-save" })).toHaveProperty("checked", false);
  expect(create).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
});

it("refreshes the report without an editor and reuses the latest snapshot on a line link", async () => {
  const path = "refresh.diff";
  const read = vi.fn().mockReturnValueOnce({ ...file, content: "" })
    .mockReturnValueOnce({ ...file, content: patch, sha256: "latest" });
  const write = vi.fn(() => ({ outcome: "written", sha256: "new" }));
  const slot = mount(null, read, write, undefined, path);
  await screen.findByText(/No file changes/);
  fireEvent.click(button("Reload from disk"));
  await screen.findByText("2 files changed");
  expect(create).not.toHaveBeenCalled();
  slot.lifecycle.rerender(<Component {...base} path={path} experimental_lineRange={range(4)} />);
  await waitFor(() => expect(editor.setSelection).toHaveBeenCalledWith(expect.objectContaining(range(4))));
  expect(read).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ value: patch }));
  changeContent("raw edit");
  fireEvent.click(button("Save"));
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ path, expectedSha256: "latest" })));
});

it("opens explicit line targets in Raw and falls back safely for incomplete or empty patches", async () => {
  mount(range(3), () => ({ ...file, content: "bad" }), undefined, undefined, "partial.patch");
  await waitFor(() => expect(editor.setSelection).toHaveBeenCalledWith(expect.objectContaining(range(3))));
  fireEvent.click(button("Preview"));
  expect(screen.getByText(/Incomplete or unsupported/)).toBeTruthy();
  fireEvent.click(button("Open Raw"));
  expect(editor.setSelection).toHaveBeenLastCalledWith(expect.objectContaining(range(1)));
  editor.getValue.mockReturnValue("");
  fireEvent.click(button("Preview"));
  expect(screen.getByText(/No file changes/)).toBeTruthy();
});

it("keeps a single live model, save controller and undo history through layout and editor changes", async () => {
  const write = vi.fn(() => ({ outcome: "written", sha256: "new" }));
  const read = vi.fn(() => file);
  mount(null, read, write);
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("checkbox", { name: "Auto-save" }));
  changeContent("unsaved");
  fireEvent.click(button("Compare"));
  await waitFor(() => expect(createDiffEditor).toHaveBeenCalledOnce());
  expect(createModel).toHaveBeenCalledWith(file.content, "typescript");
  expect(createDiffEditor).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ originalEditable: false, ignoreTrimWhitespace: false }));
  const shared = editor.getModel.mock.results.at(-1)!.value;
  expect(diff.setModel).toHaveBeenCalledWith({ original, modified: shared });
  diff.getLineChanges.mockReturnValue([
    { originalStartLineNumber: 1, originalEndLineNumber: 0, modifiedStartLineNumber: 2, modifiedEndLineNumber: 4 },
    { originalStartLineNumber: 8, originalEndLineNumber: 9, modifiedStartLineNumber: 10, modifiedEndLineNumber: 0 },
  ]);
  act(() => diff.onDidUpdateDiff.mock.calls.at(-1)![0]());
  expect(screen.getByText("+3")).toBeTruthy();
  expect(screen.getByText("−2")).toBeTruthy();
  fireEvent.click(button("Next change"));
  fireEvent.click(button("Previous change"));
  expect(diff.goToDiff.mock.calls).toEqual([["next"], ["previous"]]);
  fireEvent.click(button("Split"));
  expect(diff.updateOptions).toHaveBeenLastCalledWith(expect.objectContaining({ renderSideBySide: true }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Wrap" }));
  expect(diff.updateOptions).toHaveBeenLastCalledWith(expect.objectContaining({ renderSideBySide: true, diffWordWrap: "on" }));
  expect(createDiffEditor).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
  changeContent("typed on the right");
  await act(async () => modified.addCommand.mock.calls.at(-1)![1]());
  expect(write).toHaveBeenCalledExactlyOnceWith({ source: base.source, path: base.path, content: "typed on the right", expectedSha256: "hash" });
  diff.getLineChanges.mockReturnValue([]);
  act(() => diff.onDidUpdateDiff.mock.calls.at(-1)![0]());
  expect(screen.getByText("No changes")).toBeTruthy();
  fireEvent.click(button("Editor"));
  expect(original.dispose).toHaveBeenCalledOnce();
  expect(diff.dispose).toHaveBeenCalledOnce();
  expect(diff.setModel).toHaveBeenLastCalledWith(null);
  expect(shared.dispose).not.toHaveBeenCalled();
  expect(editor.setValue).not.toHaveBeenCalled();
  expect(editor.dispose).not.toHaveBeenCalled();
  expect(screen.getByRole("checkbox", { name: "Auto-save" })).toHaveProperty("checked", false);
});

it("reads the disk version on conflict without reloading or overwriting unsaved edits", async () => {
  const read = vi.fn().mockReturnValueOnce(file).mockReturnValue({ ...file, content: "another edit", sha256: "new" });
  const write = vi.fn(() => ({ outcome: "conflict", currentSha256: "new" }));
  mount(null, read, write);
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  changeContent("my edit");
  fireEvent.click(button("Save"));
  await screen.findByText(/changed on disk/);
  fireEvent.click(button("Compare"));
  await waitFor(() => expect(createModel).toHaveBeenCalledWith("another edit", "typescript"));
  expect(screen.getByLabelText("Original")).toHaveProperty("value", "disk");
  fireEvent.click(button("Re-read disk"));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  expect(write).toHaveBeenCalledOnce();
  expect(editor.setValue).not.toHaveBeenCalled();
  expect(button("Overwrite")).toBeTruthy();
});

it("compares a tree selection while protecting the active file and ignoring obsolete reads", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  try {
    let finish!: (value: typeof file) => void;
    const pending = new Promise<typeof file>(resolve => { finish = resolve; });
    const read = vi.fn().mockReturnValueOnce(file).mockReturnValueOnce(pending)
      .mockReturnValueOnce({ kind: "unsupported", reason: "This file is not text" })
      .mockReturnValueOnce({ ...file, content: "base", absolutePath: "/fixture/base.py" });
    const write = vi.fn(() => ({ outcome: "written", sha256: "saved" }));
    const tree = vi.fn(() => ({ root: "/fixture", truncated: false, entries: [{ path: "prior.ts", kind: "file" }] }));
    mount(null, read, write, undefined, base.path, tree);
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    fireEvent.click(button("Compare"));
    fireEvent.change(screen.getByLabelText("Original"), { target: { value: "file" } });
    fireEvent.click(await screen.findByRole("button", { name: "prior.ts" }));
    await waitFor(() => expect(read).toHaveBeenCalledWith({ source: base.source, path: base.path, comparisonPath: "prior.ts" }));
    fireEvent.change(screen.getByLabelText("Original file path"), { target: { value: "image.png" } });
    fireEvent.click(button("Load"));
    expect((await screen.findByRole("alert")).textContent).toBe("This file is not text");
    fireEvent.change(screen.getByLabelText("Original file path"), { target: { value: "base.py" } });
    fireEvent.click(button("Load"));
    await waitFor(() => expect(createModel).toHaveBeenCalledWith("base", "python"));
    await act(async () => finish({ ...file, content: "stale" }));
    expect(createModel).not.toHaveBeenCalledWith("stale", expect.anything());
    expect(create).toHaveBeenCalledOnce();
    changeContent("right pane");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith({ source: base.source, path: base.path, content: "right pane", expectedSha256: "hash" }));
  } finally {
    vi.unstubAllGlobals();
    if (scrollIntoView) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scrollIntoView);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});
