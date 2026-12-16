import { expect, it, vi } from "vitest";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { createFileEditorHandlers } from "./server.js";
import { editorRpcContract } from "./contracts.js";
import { patchReferences } from "./lib/patch-references.js";

const threadId = "thr_review", hostId = "work";
const root = "/data/thread-storage/" + threadId;
const patch = [
  "diff --git a/src/core.go b/src/core.go", "--- a/src/core.go", "+++ b/src/core.go", "@@ -1 +1 @@", "-old", "+new",
  "diff --git a/src/old_test.go b/src/core_test.go", "similarity index 100%", "rename from src/old_test.go", "rename to src/core_test.go",
].join("\n");
const file = (content: string) => ({ content, contentEncoding: "utf8", sizeBytes: content.length, sha256: "version" });
const report = (path: string) => ({ name: path.split("/").pop()!, path });

function setup(rootPath = root) {
  const read = vi.fn(() => file(patch));
  const storageLocation = vi.fn(() => ({ hostId, storageRootPath: rootPath }));
  const storageFiles = vi.fn(() => ({ storageRootPath: rootPath, truncated: false, files: [report("review.diff")] }));
  const { bb, harness } = createFakePluginHost({
    pluginId: "247c", experimental_hostEntry: true,
    sdk: { threads: { storageLocation, storageFiles }, files: { read } },
  });
  bb.rpc.register(editorRpcContract, createFileEditorHandlers(bb, undefined, id => id === threadId));
  return { harness, read, storageLocation, storageFiles, list: (id = threadId) => harness.callRpc("editorWorkerPatches", { threadId: id }) };
}

it("only lists the worker's reports and returns verified header locations without exposing the patch text", async () => {
  const { harness, list, read, storageFiles, storageLocation } = setup();
  expect(await list("thr_other")).toEqual([]);
  expect(storageLocation).not.toHaveBeenCalled();
  expect(storageFiles).not.toHaveBeenCalled();
  const relativePath = "reviews/review 1.diff";
  storageFiles.mockReturnValue({ storageRootPath: root, truncated: false, files: [
    relativePath, "../other.diff", "/absolute.diff", "unsafe/../escape.patch", "C:\\outside.patch",
    "Attachments/received.diff", "app/node_modules/tool/fixture.diff", ".private/review.patch",
    "notes.txt", "changes.diff.full", "bad.patch", "bin.patch", "gone.diff",
  ].map(report) });
  read.mockReturnValueOnce(file(patch)).mockReturnValueOnce(file("invalid"))
    .mockReturnValueOnce({ ...file(patch), contentEncoding: "base64" })
    .mockImplementationOnce(() => { throw new Error("gone"); });
  expect(await list()).toEqual([{
    path: root + "/" + relativePath, relativePath, files: [
      { path: "src/core.go", startLine: 1 }, { path: "src/core_test.go", oldPath: "src/old_test.go", startLine: 7 },
    ],
  }]);
  expect(read.mock.calls).toEqual([relativePath, "bad.patch", "bin.patch", "gone.diff"].map(path => [
    { hostId, rootPath: root, path: root + "/" + path },
  ]));
  expect(harness.inspection.sdk.callsTo("files.write")).toHaveLength(0);
  await harness.lifecycle.dispose();
});

it("does not turn a different root, a partial listing or a limit overflow into a unique match", async () => {
  const { harness, list, read, storageFiles } = setup();
  const files = [report("review.diff")];
  for (const result of [
    { storageRootPath: "/other", truncated: false, files }, { storageRootPath: root, truncated: true, files },
    { storageRootPath: root, truncated: false, files: Array.from({ length: 33 }, (_, i) => report(i + ".diff")) },
  ]) {
    storageFiles.mockReturnValueOnce(result);
    expect(await list()).toEqual([]);
  }
  expect(read).not.toHaveBeenCalled();
  read.mockReturnValueOnce({ ...file(patch), sizeBytes: 9 * 1024 * 1024 });
  expect(await list()).toEqual([]);
  await harness.lifecycle.dispose();
});

it("retains remote path conventions for BB preview", async () => {
  const { list, read, harness } = setup("D:\\Storage\\thread");
  expect(await list()).toMatchObject([{ path: "D:\\Storage\\thread\\review.diff", relativePath: "review.diff" }]);
  expect(read).toHaveBeenCalledWith({ hostId, rootPath: "D:\\Storage\\thread", path: "D:\\Storage\\thread\\review.diff" });
  await harness.lifecycle.dispose();
});

it("matches the nearest named revision, unambiguous suffixes and both names of a rename", () => {
  const match = patchReferences([
    { path: "/p1", relativePath: "work-12345678901.diff", files: [
      { path: "src/a/core.go", startLine: 88 }, { path: "src/b/core.go", startLine: 111 },
    ] },
    { path: "/p2", relativePath: "work_abcde1234567.diff", files: [
      { path: "src/a/core.go", startLine: 11 }, { path: "src/test.go", oldPath: "lib/test.go", startLine: 42 },
    ] },
  ]);
  expect(match("core.go", () => [])).toHaveLength(3);
  expect(match("./a/core.go:33", () => ["abcde12", "12345678901"])).toMatchObject([{ path: "/p2", line: 11 }]);
  expect(match("src/a/core.go", () => ["12345678901"])).toMatchObject([{ path: "/p1", line: 88 }]);
  expect(match("core.go", () => ["12345678901 and abcde1234567"])).toHaveLength(3);
  expect(match("b/core.go", () => ["abcde12"])).toEqual([]);
  expect(match("b/core.go", () => ["revision 987acbd", "12345678901"])).toEqual([]);
  expect(match("b/core.go", () => ["issue 1237890"])).toHaveLength(1);
  for (const label of ["lib/test.go", "src/test.go", "test.go"]) {
    expect(match(label, () => [])).toMatchObject([{ file: "src/test.go", line: 42 }]);
  }
  for (const label of ["unlisted.go", "../test.go", "x/a/core.go", "/src/test.go", "tests.go", "core.go()"]) {
    expect(match(label, () => [])).toEqual([]);
  }
});
