import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { createFileEditorHandlers } from "./server";
import { editorRpcContract } from "./contracts";
import { fixture } from "../test-support";
function plugin(bb: BbPluginApi) { bb.rpc.register(editorRpcContract, createFileEditorHandlers(bb)); }

it("ships the editor RPC in 247C and routes reveal to the file's host without reading or saving it", async () => {
  const f = await fixture();
  try {
    f.harness.sdk.stub("threads.storageLocation", () => ({ hostId: "storage-host", storageRootPath: "/storage/thread" }));
    f.harness.sdk.stub("files.createPreview", () => ({ baseUrl: "/preview/editor", expiresAtMs: Date.now() + 3_600_000 }));
    // The fake records the requested host even without a host process driver.
    await expect(f.harness.behavior.callRpc("editorReveal", {
      path: "notes.txt", source: { kind: "thread-storage", threadId: "thread", environmentId: null, projectId: null },
    })).rejects.toThrow();
    expect(f.harness.experimental_hostRpcCalls).toMatchObject([
      { hostId: "storage-host", method: "revealFile", input: { path: "/storage/thread/notes.txt", rootPath: "/storage/thread" } },
    ]);
    expect(f.harness.inspection.sdk.callsTo("files.write")).toHaveLength(0);
    expect(f.harness.inspection.sdk.callsTo("files.read")).toHaveLength(0);
    expect(await f.harness.behavior.callRpc("editorAssets", null)).toBeDefined();
  } finally { await f.harness.lifecycle.dispose(); }
});

const source = {
  kind: "thread-storage",
  threadId: "thread-editor-test",
  environmentId: "environment-editor-test",
  projectId: null,
};
const storageRootPath = "/remote-storage/thread-editor-test";
const hostId = "remote-editor-host";

async function setup() {
  const storageLocation = vi.fn(() => ({ hostId, storageRootPath }));
  const read = vi.fn(() => ({
    content: "saved text",
    contentEncoding: "utf8",
    sizeBytes: 10,
    sha256: "original",
  }));
  const listPaths = vi.fn(() => ({
    paths: [{ path: "notes/document.txt", kind: "file" }],
    truncated: false,
  }));
  const write = vi.fn<BbPluginApi["sdk"]["files"]["write"]>().mockResolvedValue({ outcome: "written", sha256: "updated", sizeBytes: 11 });
  const { bb, harness } = createFakePluginHost({
    pluginId: "247c", experimental_hostEntry: true,
    sdk: {
      system: { config: () => ({ dataDir: "/server-data" }) },
      environments: { get: () => ({ hostId, path: "/workspace" }) },
      threads: { storageLocation },
      files: { read, listPaths, write },
    },
  });
  await plugin(bb);
  return { harness, storageLocation, read, listPaths, write };
}

describe("thread storage host routing", () => {
  it("reads full text from the same authorized report and fixed sibling only when the section still matches", async () => {
    const { harness, read, write } = await setup();
    const header = "--- a/../../elsewhere.ts\n+++ b/../../elsewhere.ts\n";
    const section = header + "@@ -2 +2 @@\n-old\n+new\n";
    const whole = header + "@@ -1,3 +1,3 @@\n start\n-old\n+new\n end\n";
    const data = (content: string) => ({ content, contentEncoding: "utf8", sizeBytes: content.length, sha256: "version" });
    const input = { source, path: "out/changes.diff", line: 1, section };
    read.mockReturnValue(data(section)).mockReturnValueOnce(data(section)).mockReturnValueOnce(data(whole));
    expect(await harness.callRpc("editorFullFile", input)).toEqual({ before: "start\nold\nend\n", after: "start\nnew\nend\n" });
    const path = storageRootPath + "/" + input.path;
    expect(read.mock.calls).toEqual([path, path + ".full"].map(path => [{ hostId, rootPath: storageRootPath, path }]));
    read.mockClear();
    expect(await harness.callRpc("editorFullFile", { ...input, path: "notes.txt" })).toBeNull();
    expect(read).not.toHaveBeenCalled();
    await expect(harness.callRpc("editorFullFile", { ...input, path: "../other.patch" })).rejects.toThrow("inside");
    for (const invalid of [{ line: 2 }, { section: section.replace("+new", "+unsaved") }]) {
      expect(await harness.callRpc("editorFullFile", { ...input, ...invalid })).toBeNull();
    }
    expect(read.mock.calls).toEqual(Array(2).fill([{ hostId, rootPath: storageRootPath, path }]));
    expect(write).not.toHaveBeenCalled();
  });

  it("preserves Windows paths when the server runs on another operating system", async () => {
    const { harness, storageLocation, read } = await setup();
    storageLocation.mockReturnValue({ hostId, storageRootPath: "C:\\Storage\\thread" });
    await harness.behavior.callRpc("editorRead", { source, path: "notes/document.txt" });
    expect(read).toHaveBeenCalledWith({ hostId, rootPath: "C:\\Storage\\thread", path: "C:\\Storage\\thread\\notes\\document.txt" });
  });
  it("reads from the thread's storage host and root", async () => {
    const { harness, read, storageLocation } = await setup();
    const result = await harness.callRpc("editorRead", {
      source,
      path: "notes/document.txt",
    });
    expect(read).toHaveBeenCalledWith({
      hostId,
      rootPath: storageRootPath,
      path: `${storageRootPath}/notes/document.txt`,
    });
    expect(storageLocation).toHaveBeenCalledWith({ threadId: source.threadId });
    expect(result).toMatchObject({
      kind: "text",
      content: "saved text",
      absolutePath: `${storageRootPath}/notes/document.txt`,
    });
  });

  it("only reads the selected original on the active file's host and never changes the write target", async () => {
    const { harness, read, write } = await setup();
    const input = { source, path: "target.ts", comparisonPath: "history/before.ts" };
    await harness.callRpc("editorRead", input);
    expect(read).toHaveBeenCalledWith({ hostId, rootPath: storageRootPath, path: storageRootPath + "/history/before.ts" });
    await expect(harness.callRpc("editorRead", { ...input, comparisonPath: "../other.ts" })).rejects.toThrow("inside");
    await expect(harness.callRpc("editorRead", { ...input, comparisonPath: "/etc/example.txt" })).rejects.toThrow("inside");
    await expect(harness.callRpc("editorWrite", { ...input, content: "x", expectedSha256: "old" })).rejects.toThrow();
    expect(read).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
  });

  it("uses the active host directory for file selection and resolves Windows paths on a remote machine", async () => {
    const { harness, read, listPaths } = await setup();
    const input = { source: { ...source, kind: "host" }, path: "C:\\Work\\src\\file.ts" };
    await harness.callRpc("editorTree", input);
    expect(listPaths).toHaveBeenCalledWith(expect.objectContaining({ path: "C:\\Work\\src", hostId }));
    await harness.callRpc("editorRead", { ...input, comparisonPath: "previous/file.ts" });
    expect(read).toHaveBeenCalledWith({ hostId, rootPath: "C:\\Work\\src\\previous", path: "C:\\Work\\src\\previous\\file.ts" });
    await harness.callRpc("editorRead", { ...input, comparisonPath: "D:\\Other\\first.ts" });
    expect(read).toHaveBeenCalledWith({ hostId, rootPath: "D:\\Other", path: "D:\\Other\\first.ts" });
  });

  it("accepts absolute comparison paths within the workspace and rejects escapes", async () => {
    const { harness, read } = await setup();
    const input = { source: { ...source, kind: "workspace" }, path: "target.ts" };
    await harness.callRpc("editorRead", { ...input, comparisonPath: "/workspace/src/original.ts" });
    expect(read).toHaveBeenCalledWith({ hostId, rootPath: "/workspace", path: "/workspace/src/original.ts" });
    await expect(harness.callRpc("editorRead", { ...input, comparisonPath: "/workspace2/outside.ts" })).rejects.toThrow("inside");
    expect(read).toHaveBeenCalledOnce();
  });

  it("lists the thread's storage host and root", async () => {
    const { harness, listPaths } = await setup();
    const result = await harness.callRpc("editorTree", { source });
    expect(listPaths).toHaveBeenCalledWith({
      hostId,
      path: storageRootPath,
      includeFiles: true,
      includeDirectories: true,
      includeHidden: true,
      limit: 10_000,
    });
    expect(result).toEqual({
      root: storageRootPath,
      entries: [{ path: "notes/document.txt", kind: "file" }],
      truncated: false,
    });
  });

  it("saves to the thread's storage host with the expected version", async () => {
    const { harness, write } = await setup();
    const result = await harness.callRpc("editorWrite", {
      source,
      path: "notes/document.txt",
      content: "edited text",
      expectedSha256: "original",
    });
    expect(write).toHaveBeenCalledWith({
      hostId,
      rootPath: storageRootPath,
      path: `${storageRootPath}/notes/document.txt`,
      content: "edited text",
      contentEncoding: "utf8",
      expectedSha256: "original",
    });
    expect(result).toEqual({ outcome: "written", sha256: "updated" });
  });
});

it("serves packaged editor assets on first open, reuses the lease and reopens after a plugin restart", async () => {
  const createPreview = vi.fn((_input: Parameters<BbPluginApi["sdk"]["files"]["createPreview"]>[0]) => ({ baseUrl: "https://preview.test/editor", expiresAtMs: Date.now() + 60 * 60 * 1000 }));
  const { bb, harness } = createFakePluginHost({ pluginId: "247c", experimental_hostEntry: true, sdk: { files: { createPreview } } });
  try {
    await plugin(bb);
    const first = await harness.behavior.callRpc("editorAssets", null);
    expect(first).toMatchObject({ baseUrl: "https://preview.test/editor" });
    expect(createPreview.mock.calls[0]?.[0]).toMatchObject({ rootPath: expect.stringMatching(/dist[/\\]monaco$/) });
    expect(await harness.behavior.callRpc("editorAssets", null)).toEqual(first);
    expect(createPreview).toHaveBeenCalledTimes(1);
    const restarted = await harness.lifecycle.reload(plugin);
    try {
      expect(await restarted.harness.behavior.callRpc("editorAssets", null)).toMatchObject({ baseUrl: "https://preview.test/editor" });
      expect(createPreview).toHaveBeenCalledTimes(2);
    } finally { await restarted.harness.lifecycle.dispose(); }
  } finally { await harness.lifecycle.dispose(); }
});


describe("save conflicts", () => {
  it("explicit overwrite does not request create-only semantics", async () => {
    const { harness, write } = await setup();
    write.mockImplementation(async (input) => input.expectedSha256 === undefined
      ? { outcome: "written", sha256: "overwritten", sizeBytes: 11 }
      : { outcome: "conflict", currentSha256: "existing-file" });
    const result = await harness.callRpc("editorWrite", {
      source, path: "notes/document.txt", content: "my changes", expectedSha256: null,
    });
    expect(result).toEqual({ outcome: "written", sha256: "overwritten" });
    expect(write.mock.calls[0]?.[0]).not.toHaveProperty("expectedSha256");
  });

  it("accepts an already saved identical buffer without another write", async () => {
    const { harness, write } = await setup();
    const content = "Previously saved text: café\r\n";
    const sha256 = createHash("sha256").update(content, "utf8").digest("hex");
    write.mockResolvedValue({ outcome: "conflict", currentSha256: sha256 });
    const result = await harness.callRpc("editorWrite", {
      source, path: "notes/document.txt", content, expectedSha256: "old-version",
    });
    expect(result).toEqual({ outcome: "written", sha256 });
    expect(write).toHaveBeenCalledOnce();
  });

  it.each(["different-version", null])("keeps a real conflict (%s) and never overwrites automatically", async (currentSha256) => {
    const { harness, write } = await setup();
    write.mockResolvedValue({ outcome: "conflict", currentSha256 });
    const result = await harness.callRpc("editorWrite", {
      source, path: "notes/document.txt", content: "my changes", expectedSha256: "old-version",
    });
    expect(result).toEqual({ outcome: "conflict", currentSha256 });
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0]?.[0].expectedSha256).toBe("old-version");
  });
});
