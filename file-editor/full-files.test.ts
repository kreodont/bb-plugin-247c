import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { attachFullFiles } from "./full-files.js";
import { parsePatch } from "./lib/patch.js";

function report(text: string) {
  const review = parsePatch(text, "review.diff");
  if ("error" in review) throw new Error(review.error);
  return review;
}

const utf8 = (content: string) => ({ content, contentEncoding: "utf8", sizeBytes: Buffer.byteLength(content) });
const oid = (content: string, algorithm = "sha1") => createHash(algorithm)
  .update("blob " + Buffer.byteLength(content) + "\0").update(content).digest("hex");
const header = "--- a/code.ts\n+++ b/code.ts\n";
const before = "α\noriginal\nunchanged\nold\nend";
const after = "α\nreplacement\nunchanged\nnew\nend";
const base = "diff --git a/code.ts b/code.ts\n";
const index = (length = 40) => "index " + oid(before).slice(0, length) + ".." + oid(after).slice(0, length) + " 100644\n";
const compact = base + index(10) + header + "@@ -2 +2 @@\n-original\n+replacement\n@@ -4 +4 @@\n-old\n+new\n";
const complete = base + index() + header + "@@ -1,5 +1,5 @@\n α\n-original\n+replacement\n unchanged\n-old\n+new\n end\n\\ No newline at end of file\n";

it("matches abbreviated Git IDs and multiple hunks against both complete blobs without changing the saved sections", async () => {
  const review = report(compact);
  const read = vi.fn(async () => utf8(complete));
  await attachFullFiles(review, read);
  expect(read).toHaveBeenCalledExactlyOnceWith();
  expect(review.files[0]).toMatchObject({ versions: { before, after }, patch: compact, startLine: 1, additions: 2, deletions: 2 });
});

it("uses complete verified Git changes inline, including SHA-256, CRLF and a missing final newline on one side", async () => {
  const ids = "index " + oid("one\r\nold", "sha256") + ".." + oid("one\r\nnew\r\n", "sha256") + "\n";
  const review = report(base + ids + header + "@@ -1,2 +1,2 @@\n one\r\n-old\n\\ No newline at end of file\n+new\r\n");
  const read = vi.fn();
  await attachFullFiles(review, read);
  expect(review.files[0].versions).toEqual({ before: "one\nold", after: "one\nnew\n" });
  expect(read).not.toHaveBeenCalled();
});

it("never guesses that a hunk starting on line one contains the entire file", async () => {
  for (const prefix of ["", base + index(7)]) {
    const review = report(prefix + header + "@@ -1,2 +1,2 @@\n α\n-original\n+replacement\n");
    await attachFullFiles(review, async () => { throw new Error("Missing file"); });
    expect(review.files[0].versions).toBeUndefined();
  }
});

it("recovers additions, deletions and empty files inline without requesting extra data", async () => {
  const review = report([
    "--- /dev/null", "+++ b/added.md", "@@ -0,0 +1,2 @@", "+first", "+second", "\\ No newline at end of file",
    "--- a/removed.md", "+++ /dev/null", "@@ -1 +0,0 @@", "-gone",
    "diff --git a/empty b/empty", "new file mode 100644", "index 0000000..e69de29",
    "diff --git a/old b/old", "deleted file mode 100644", "index e69de29..0000000",
    "diff --git a/empty.png b/empty.png", "Binary files a/empty.png and b/empty.png differ",
  ].join("\n"));
  const read = vi.fn();
  await attachFullFiles(review, read);
  expect(review.files.map(file => file.versions)).toEqual([
    { after: "first\nsecond" }, { before: "gone\n" }, { after: "" }, { before: "" }, undefined,
  ]);
  expect(read).not.toHaveBeenCalled();
});

it("requires paths, hunk positions and both changed texts to match a plain unified export", async () => {
  const plain = compact.replace(base + index(10), "");
  const full = complete.replace(base + index(), "");
  for (const change of [full, full.replace("original", "wrong"), full.replace("replacement", "wrong"),
    full.replace("a/code.ts", "a/other.ts"), full.replace("-1,5 +1,5", "-2,5 +2,5"), full.replace(" unchanged", "-unchanged\n+unchanged")]) {
    const review = report(plain);
    await attachFullFiles(review, async () => utf8(change));
    expect(review.files[0].versions).toEqual(change === full ? { before, after } : undefined);
  }
});

it("rejects stale contexts, conflicting IDs, malformed exports, ambiguity and oversized or binary data", async () => {
  for (const extra of [
    utf8(complete.replace(index(), "index " + "1".repeat(40) + ".." + oid(after) + "\n")),
    utf8(complete.replace(index(), "").replace(" unchanged", " different")),
    utf8(complete.replace("b/code.ts", "b/other.ts").replace("+++ b/code.ts", "+++ b/other.ts")),
    utf8(complete.replace(" end\n", "")), utf8(complete + complete), utf8(compact),
    utf8(complete + "\0"), { ...utf8(complete), contentEncoding: "base64" },
    { ...utf8(complete), sizeBytes: 8 * 1024 * 1024 + 1 },
  ]) {
    const review = report(compact);
    await attachFullFiles(review, async () => extra);
    expect(review.files[0].versions).toBeUndefined();
  }
  const repeated = report(compact + compact);
  await attachFullFiles(repeated, async () => utf8(complete));
  expect(repeated.files.every(file => !file.versions)).toBe(true);
});

it("keeps a legacy or incomplete review usable if the optional read fails or arrives out of order", async () => {
  const read = vi.fn(async () => utf8(complete));
  await attachFullFiles({ error: "invalid" }, read);
  expect(read).not.toHaveBeenCalled();
  const review = report(compact + compact.replaceAll("code.ts", "other.ts"));
  await attachFullFiles(review, read);
  expect(review.files[0].versions).toEqual({ before, after });
  expect(review.files[1].versions).toBeUndefined();
});
