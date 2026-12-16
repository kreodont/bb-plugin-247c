import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { posix, win32 } from "node:path";
import type { PatchReport } from "./contracts.js";
import { isPatchPath, parsePatch } from "./lib/patch.js";

function reportPath(path: string) {
  return isPatchPath(path) && path.length <= 4096 && !/[:\\\x00-\x1f]/.test(path) &&
    path.split("/").every(part => part && !part.startsWith(".") && part !== "Attachments" && part !== "node_modules");
}

// Scan saved reports in the worker's own storage only. Neither message text
// nor a path in a patch header can select a file to read.
export async function workerPatches(bb: BbPluginApi, threadId: string): Promise<PatchReport[]> {
  const { hostId, storageRootPath: rootPath } = await bb.sdk.threads.storageLocation({ threadId });
  if (!hostId) return [];
  const lists = await Promise.all([".diff", ".patch"].map(query =>
    bb.sdk.threads.storageFiles({ threadId, query, limit: "1000" })));
  if (lists.some(list => list.storageRootPath !== rootPath || list.truncated)) return [];
  const api = /^(?:[a-z]:[\\/]|\\\\)/i.test(rootPath) ? win32 : posix;
  const reports = new Set(lists.flatMap(list => list.files.map(file => file.path)).filter(reportPath));
  // Avoid turning an incomplete search into a false unique match.
  if (reports.size > 32) return [];
  const result: PatchReport[] = [];
  let bytes = 0, count = 0;
  for (const relativePath of reports) {
    const path = api.join(rootPath, relativePath);
    try {
      const file = await bb.sdk.files.read({ hostId, rootPath, path });
      bytes += file.sizeBytes;
      if (bytes > 16 * 1024 * 1024) return [];
      if (file.contentEncoding !== "utf8" || file.sizeBytes > 8 * 1024 * 1024 || file.content.includes("\0")) continue;
      const parsed = parsePatch(file.content, relativePath);
      if ("error" in parsed || !parsed.files.length) continue;
      count += parsed.files.length;
      if (count > 4096) return [];
      result.push({
        path, relativePath,
        files: parsed.files.map(({ path, oldPath, startLine }) => ({ path, startLine, ...(oldPath && { oldPath }) })),
      });
    } catch {
      // A report may disappear between listing and reading the directory.
    }
  }
  return result;
}
