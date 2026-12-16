export type ChangeKind = "Added" | "Deleted" | "Renamed" | "Copied" | "Modified";

export type FileVersions = { before?: string; after?: string };

export type PatchFile = {
  path: string;
  oldPath?: string;
  kind: ChangeKind;
  additions: number;
  deletions: number;
  binary: boolean;
  patch: string;
  startLine: number;
  tooLarge: boolean;
  versions?: FileVersions;
};

export type PatchReview = { files: PatchFile[]; additions: number; deletions: number } | { error: string };

type Target = { startLineNumber: number; endLineNumber: number };
export type PatchPreview = { review: PatchReview; index: number; target?: Target };

// Only an exact, single-line section header is a file link. Other line
// requests keep their original meaning, including ranges that cross files.
export function patchPreview(review: PatchReview, target?: Target | null): PatchPreview | null {
  if (!target) return { review, index: 0 };
  if ("error" in review || target.startLineNumber !== target.endLineNumber) return null;
  const index = review.files.findIndex(file => file.startLine === target.startLineNumber);
  return index < 0 ? null : { review, index, target };
}

export function patchFileLink(path: string, file?: Pick<PatchFile, "path" | "startLine">): string | null {
  // Only the user-opened patch is a link destination. A path from its
  // untrusted headers can supply the visible label, never the URL.
  if (!path || /[<>\r\n]/.test(path)) return null;
  const name = (file?.path ?? path).split(/[\\/]/).pop() || "File";
  const label = name.replace(/[\x00-\x1f\x7f]/g, " ").replace(/[\\[\]*<>\x60]|(?<!\w)_|_(?!\w)/g, "\\$&");
  const destination = file ? path + ":" + file.startLine : path;
  return "[" + label + "](" + (/[\s()]/.test(path) ? "<" + destination + ">" : destination) + ")";
}

export function isPatchPath(path: string) {
  return /\.(?:patch|diff)$/i.test(path);
}

// Git quotes paths containing non-ASCII bytes using C-style octal escapes.
// These names are labels only. Never resolve a patch header as a file to read.
function unquote(value: string) {
  if (!value.startsWith('"') || !value.endsWith('"')) return value;
  return value.slice(1, -1).replace(/(?:\\[0-7]{3})+|\\./g, (escape) => {
    if (escape.length === 2) {
      const special: Record<string, string> = { n: "\n", r: "\r", t: "\t", "\\": "\\", '"': '"' };
      return special[escape[1]] ?? escape;
    }
    const bytes = escape.slice(1).split("\\").map((octal) => parseInt(octal, 8));
    return new TextDecoder().decode(new Uint8Array(bytes));
  });
}

function headerPath(header: string) {
  return unquote(header.slice(4).split("\t", 1)[0]);
}

// Used for metadata-only Git records. Explicit ---/+++ and rename/copy paths
// take priority, since spaces in an unquoted Git path can be ambiguous.
function gitPaths(header: string): [string, string] {
  const rest = header.slice("diff --git ".length);
  const first = /^"(?:[^"\\]|\\.)*" /.exec(rest);
  let split = first ? first[0].length - 1 : rest.indexOf(" b/");
  if (split < 0) split = rest.indexOf(" ");
  return split < 0 ? ["", ""] : [unquote(rest.slice(0, split)), unquote(rest.slice(split + 1))];
}

const MAX_FILES = 1000;
const MAX_LINES = 100_000;
const INVALID = "Incomplete or unsupported patch.";
const OVERSIZED = "This patch is too large to preview.";

// The BB diff component takes one file at a time. Track both hunk counts so
// deleted '---' and added '+++' lines cannot start a second file by accident.
export function parsePatch(content: string, name: string): PatchReview {
  const lines = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split("\n", MAX_LINES + 1);
  if (lines.length > MAX_LINES) return { error: OVERSIZED };
  const files: PatchFile[] = [];
  let additions = 0, deletions = 0, i = 0;
  const pair = () => lines[i]?.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ");
  while (i < lines.length) {
    const git = lines[i].startsWith("diff --git ");
    if (!git && !pair() && !lines[i].startsWith("@@ ")) {
      if (/^(?:diff --(?:cc|combined) |@@@|--- |\+\+\+ )/.test(lines[i])) return { error: INVALID };
      i++;
      continue;
    }
    if (files.length >= MAX_FILES) return { error: OVERSIZED };
    if (lines[i].length > 32_768) return { error: OVERSIZED };
    const start = i;
    let [before, after] = git ? gitPaths(lines[i++]) : ["", ""];
    let kind: ChangeKind = "Modified";
    let paths = false, literalPaths = false, binary = false, metadata = false;
    let added = 0, removed = 0, hunks = 0, longLine = false;
    while (i < lines.length) {
      const line = lines[i];
      if (line.startsWith("diff --git ")) break;
      if (pair()) {
        if (hunks || binary) break;
        if (line.length > 32_768 || lines[i + 1].length > 32_768) return { error: OVERSIZED };
        if (paths) return { error: INVALID };
        before = headerPath(line);
        after = headerPath(lines[i + 1]);
        paths = true;
        literalPaths = false;
        i += 2;
        continue;
      }
      if (line.startsWith("@@ ")) {
        const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: |$)/.exec(line);
        if (!match || binary) return { error: INVALID };
        let oldLeft = Number(match[2] ?? 1), newLeft = Number(match[4] ?? 1);
        if (oldLeft > MAX_LINES || newLeft > MAX_LINES || Number(match[1]) > 1e9 || Number(match[3]) > 1e9) return { error: INVALID };
        hunks++;
        i++;
        while (oldLeft || newLeft) {
          const body = lines[i++];
          if (body === undefined || !/^[ +\-]/.test(body)) return { error: INVALID };
          longLine ||= body.length > 16_384;
          if (body[0] !== "+") oldLeft--;
          if (body[0] !== "-") newLeft--;
          if (oldLeft < 0 || newLeft < 0) return { error: INVALID };
          if (body[0] === "+") added++;
          if (body[0] === "-") removed++;
          if (lines[i]?.startsWith("\\ ")) i++; // No newline at end of file
        }
        continue;
      }
      if (hunks) {
        if (line !== "-- " && /^[+\- @]/.test(line)) return { error: INVALID };
        break;
      }
      if (line === "GIT binary patch" || /^Binary files .* differ$/.test(line)) {
        binary = true;
        i++;
        if (line === "GIT binary patch") {
          while (i < lines.length && !lines[i].startsWith("diff --git ")) i++;
        }
        break;
      }
      if (!git || paths) return { error: INVALID };
      if (line.length > 32_768) return { error: OVERSIZED };
      if (line.startsWith("new file mode ")) kind = "Added";
      else if (line.startsWith("deleted file mode ")) kind = "Deleted";
      else if (/^(?:rename|copy) from /.test(line)) {
        kind = line.startsWith("rename") ? "Renamed" : "Copied";
        before = unquote(line.replace(/^\w+ from /, ""));
        literalPaths = true;
      } else if (/^(?:rename|copy) to /.test(line)) after = unquote(line.replace(/^\w+ to /, ""));
      else if (line.startsWith("new mode ")) metadata = true;
      else if (/^(?:--- |\+\+\+ |@@|diff --)/.test(line)) return { error: INVALID };
      i++;
    }
    if (!hunks && !binary && (paths || (!metadata && kind === "Modified"))) return { error: INVALID };
    if (!before && !after && !git && !paths) after = name.split(/[\\/]/).pop()!.replace(/\.(?:diff|patch)$/i, "");
    if (before === "/dev/null") kind = "Added";
    if (after === "/dev/null") kind = "Deleted";
    if (!literalPaths && (git || ((before === "/dev/null" || before.startsWith("a/")) && (after === "/dev/null" || after.startsWith("b/"))))) {
      before = before.replace(/^a\//, "");
      after = after.replace(/^b\//, "");
    }
    const path = kind === "Deleted" ? before : after;
    if (!path || path === "/dev/null") return { error: INVALID };
    const patch = lines.slice(start, i).join("\n") + "\n";
    files.push({
      path, kind, binary, patch, startLine: start + 1,
      ...(before && before !== path && kind !== "Added" ? { oldPath: before } : {}),
      additions: added, deletions: removed,
      tooLarge: longLine || i - start > 10_000 || patch.length > 1_048_576,
    });
    additions += added;
    deletions += removed;
  }
  if (!files.length && content.trim()) return { error: INVALID };
  return { files, additions, deletions };
}
