import { afterEach, expect, it, vi } from "vitest";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { createReviewOpener } from "./open.js";
import type { WindowReport } from "./launcher.js";

const threadId = "thr_demo", hostId = "mac", root = "/data/thread-storage/" + threadId;
const request = { threadId, path: root + "/changes.diff", line: 7 };
const patch = [
  "diff --git a/a b/a", "--- a/a", "+++ b/a", "@@ -1 +1 @@", "-old", "+new",
  "--- /dev/null", "+++ b/test.ts", "@@ -0,0 +1 @@", "+example",
].join("\n");
const file = { content: patch, sizeBytes: patch.length, contentEncoding: "utf8", sha256: "version" };
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

function setup(platform: NodeJS.Platform = "darwin") {
  const storage = vi.fn(() => ({ hostId, storageRootPath: root }));
  const read = vi.fn<() => typeof file | Promise<typeof file>>(() => file);
  const preferences: Record<string, { value: Record<string, string> }> = {};
  const { bb, harness } = createFakePluginHost({
    pluginId: "247c",
    sdk: {
      system: { config: () => ({ primaryHostId: hostId }), uiPreferences: { list: () => ({ preferences }) } },
      threads: { storageLocation: storage }, files: { read },
    },
  });
  const window = { show: vi.fn(async (_input: WindowReport) => true), dispose: vi.fn() };
  const open = createReviewOpener(bb, window, platform);
  cleanups.push(() => harness.lifecycle.dispose());
  return { storage, read, preferences, window, open, harness };
}

it("reads only the report and its fixed companion, selects the requested section and disposes the window", async () => {
  const { open, storage, read, window, harness } = setup();
  read.mockReturnValueOnce(file).mockImplementationOnce(() => { throw new Error("Missing companion"); });
  expect(await open(request)).toEqual({ opened: true });
  expect(storage).toHaveBeenCalledWith({ threadId });
  expect(read.mock.calls).toEqual([request.path, request.path + ".full"].map(path => [{ hostId, rootPath: root, path }]));
  expect(window.show).toHaveBeenCalledWith(expect.objectContaining({
    path: request.path, preview: expect.objectContaining({ index: 1, review: expect.objectContaining({
      files: [expect.not.objectContaining({ versions: expect.anything() }), expect.objectContaining({ versions: { after: "example\n" } })],
    }) }),
  }));
  expect(await open({ ...request, line: null })).toEqual({ opened: true });
  expect(window.show.mock.calls.at(-1)?.[0].preview.index).toBe(0);
  expect(harness.inspection.sdk.callsTo("files.write")).toHaveLength(0);
  await harness.lifecycle.dispose();
  cleanups.pop();
  expect(window.dispose).toHaveBeenCalledOnce();
});

it("leaves line targets, malformed, binary, empty or oversized reports and failed launches with BB", async () => {
  const { open, read, window } = setup();
  for (const line of [2, 4, 8, 999]) expect(await open({ ...request, line })).toEqual({ opened: false });
  for (const invalid of [{ content: "not a patch" }, { content: "" }, { sizeBytes: 9 * 1024 * 1024 }, { contentEncoding: "base64" }]) {
    read.mockReturnValueOnce({ ...file, ...invalid });
    expect(await open(request)).toEqual({ opened: false });
  }
  expect(window.show).not.toHaveBeenCalled();
  window.show.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("unavailable"));
  expect(await open(request)).toEqual({ opened: false });
  expect(await open(request)).toEqual({ opened: false });
});

it("does not start a helper or read a path outside the local owning storage", async () => {
  const { open, storage, read, window } = setup();
  for (const invalid of [
    { threadId: "thr_elsewhere" }, { path: root + "/../escape.diff" }, { path: root + "/file.js" },
    { path: "/other/thread-storage/thr_demo/changes.diff" },
  ]) expect(await open({ ...request, ...invalid })).toEqual({ opened: false });
  storage.mockReturnValueOnce({ hostId: "remote", storageRootPath: root });
  expect(await open(request)).toEqual({ opened: false });
  expect(read).not.toHaveBeenCalled();
  expect(window.show).not.toHaveBeenCalled();
  const unsupported = setup("linux");
  expect(await unsupported.open(request)).toEqual({ opened: false });
  expect(unsupported.storage).not.toHaveBeenCalled();
});

it("respects explicit file openers for the extension or a matching filename", async () => {
  const { open, preferences, read } = setup();
  preferences["fileOpener.byExtension"] = { value: { diff: "__builtin__" } };
  expect(await open(request)).toEqual({ opened: false });
  expect(read).not.toHaveBeenCalled();
  preferences["fileOpener.byFilename"] = { value: { "*.diff": "another/pick" } };
  preferences["fileOpener.byExtension"].value.diff = "247c/file-editor";
  expect(await open(request)).toEqual({ opened: false });
  preferences["fileOpener.byFilename"].value["changes.diff"] = "247c/file-editor";
  expect(await open(request)).toEqual({ opened: true });
});

it("does not let a late read replace the most recent file selection", async () => {
  const { open, read, window } = setup();
  let complete!: (result: typeof file) => void;
  read.mockReturnValueOnce(new Promise<typeof file>(resolve => { complete = resolve; }));
  const pending = open(request);
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  expect(await open({ ...request, line: 1 })).toEqual({ opened: true });
  complete(file);
  await pending;
  expect(window.show).toHaveBeenCalledOnce();
  expect(window.show.mock.calls[0][0].preview.index).toBe(0);
});

it("ignores a late companion when another file link has opened in the meantime", async () => {
  const { open, read, window } = setup();
  let complete!: (result: typeof file) => void;
  const slow = new Promise<typeof file>(resolve => { complete = resolve; });
  const context = { ...file, content: "--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n-old\n+new\n tail\n" };
  read.mockReturnValueOnce(file).mockReturnValueOnce(slow).mockReturnValueOnce(file).mockReturnValueOnce(context);
  const previous = open(request);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(await open({ ...request, line: 1 })).toEqual({ opened: true });
  complete(file);
  await previous;
  expect(window.show).toHaveBeenCalledOnce();
  const { preview } = window.show.mock.calls[0][0];
  expect(preview.index).toBe(0);
  expect(preview.review).toMatchObject({ files: [
    { versions: { before: "old\ntail\n", after: "new\ntail\n" } }, { versions: { after: "example\n" } },
  ] });
});
