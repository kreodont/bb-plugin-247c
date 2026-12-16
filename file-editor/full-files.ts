import { createHash } from "node:crypto";
import { parsePatch, type FileVersions, type PatchFile, type PatchReview } from "./lib/patch.js";

const MAX_BYTES = 8 * 1024 * 1024;
type Read = () => Promise<{ contentEncoding: string; sizeBytes: number; content: string }>;

// Only consume records already validated by parsePatch. Keep the final newline
// as part of each line so a missing newline on just one side stays unambiguous.
function* hunks(file: PatchFile) {
  const lines = file.patch.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(lines[i]);
    if (!header) continue;
    const before: string[] = [], after: string[] = [];
    while (/^[ +\-]/.test(lines[i + 1])) {
      const row = lines[++i];
      const noNewline = lines[i + 1]?.startsWith("\\ ");
      const value = row.slice(1) + (noNewline ? "" : "\n");
      if (row[0] !== "+") before.push(value);
      if (row[0] !== "-") after.push(value);
      if (noNewline) i++;
    }
    yield { oldStart: Number(header[1]), newStart: Number(header[2]), before, after };
  }
}

function blobIds(file: PatchFile) {
  return /^index ([a-f0-9]{4,64})\.\.([a-f0-9]{4,64})(?: \d+)?$/m.exec(file.patch);
}

function matchesBlob(text: string, id: string) {
  const hash = (value: string, algorithm: string) => createHash(algorithm)
    .update("blob " + Buffer.byteLength(value) + "\0").update(value).digest("hex").startsWith(id);
  // A short object name can come from either Git object format. parsePatch
  // normalizes CRLF, so also try the original Windows line endings.
  const matches = (value: string) => (id.length <= 40 && hash(value, "sha1")) || hash(value, "sha256");
  return matches(text) || (text.includes("\n") && matches(text.replaceAll("\n", "\r\n")));
}

function versions(file: PatchFile, candidate: PatchFile): FileVersions | undefined {
  if (file.binary || candidate.binary || file.kind !== candidate.kind ||
      file.path !== candidate.path || file.oldPath !== candidate.oldPath ||
      file.additions !== candidate.additions || file.deletions !== candidate.deletions) return;
  const added = file.kind === "Added", deleted = file.kind === "Deleted";
  const ids = blobIds(file);
  // A hunk beginning at line one can still be missing an unchanged suffix.
  // For ordinary patches require a Git object match or an explicit full export.
  if (!added && !deleted && !ids && candidate === file) return;
  const source = hunks(candidate);
  const all = source.next().value;
  if (!all) {
    if ((added || deleted) && ids && matchesBlob("", ids[added ? 2 : 1])) {
      return added ? { after: "" } : { before: "" };
    }
    return;
  }
  if (!source.next().done || all.oldStart !== (all.before.length ? 1 : 0) ||
      all.newStart !== (all.after.length ? 1 : 0) ||
      (added && all.before.length) || (deleted && all.after.length)) return;
  if (file !== candidate) {
    for (const part of hunks(file)) {
      if (!part.before.every((line, i) => line === all.before[part.oldStart - 1 + i]) ||
          !part.after.every((line, i) => line === all.after[part.newStart - 1 + i])) return;
    }
  }
  const before = all.before.join(""), after = all.after.join("");
  for (const pair of [ids, ...(candidate !== file ? [blobIds(candidate)] : [])]) {
    if (pair && ((!added && !matchesBlob(before, pair[1])) || (!deleted && !matchesBlob(after, pair[2])))) return;
  }
  return { ...(!added && { before }), ...(!deleted && { after }) };
}

// The caller supplies one fixed sibling of the user-opened report. Names in
// either patch only identify records in memory and never become read targets.
export async function attachFullFiles(review: PatchReview, read: Read) {
  if ("error" in review) return;
  let remaining = MAX_BYTES * 2;
  function attach(file: PatchFile, candidate: PatchFile) {
    const pair = versions(file, candidate);
    if (!pair) return;
    const size = Buffer.byteLength(pair.before ?? "") + Buffer.byteLength(pair.after ?? "");
    if (size > remaining) return;
    remaining -= size;
    file.versions = pair;
  }
  for (const file of review.files) if (!file.binary) attach(file, file);
  const missing = review.files.filter(file => !file.versions && !file.binary);
  if (!missing.length) return;
  // Older reports, intentionally omitted sources and malformed companions
  // must leave the saved diff usable.
  let extra: Awaited<ReturnType<Read>>;
  try { extra = await read(); } catch { return; }
  if (!extra || extra.contentEncoding !== "utf8" || extra.sizeBytes > MAX_BYTES || extra.content.includes("\0")) return;
  const full = parsePatch(extra.content, "context");
  if ("error" in full) return;
  const byName = new Map<string, PatchFile | null>();
  for (const file of full.files) byName.set(file.path, byName.has(file.path) ? null : file);
  const seen = new Set<string>();
  for (const file of review.files) {
    if (seen.has(file.path)) byName.delete(file.path);
    seen.add(file.path);
  }
  for (const file of missing) {
    const candidate = byName.get(file.path);
    if (candidate) attach(file, candidate);
  }
}
