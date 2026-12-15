import { expect, it } from "vitest";
import { isPatchPath, parsePatch } from "./patch.js";

it("recognizes patch extensions on any host", () => {
  expect(isPatchPath("C:\\storage\\Work.DIFF")).toBe(true);
  expect(isPatchPath("my.patch")).toBe(true);
  expect(isPatchPath("changes.diff.txt")).toBe(false);
});

it("separates multi-file Git patches without counting metadata, context or missing newlines", () => {
  const review = parsePatch([
    "From: fixture", "", "diff --git a/src/file one.ts b/src/file one.ts",
    "index 1111111..2222222 100644", "--- a/src/file one.ts\t", "+++ b/src/file one.ts\t",
    "@@ -1,2 +1,3 @@ heading", " context", "--- header", "+++ value", "+line",
    "@@ -40 +41 @@", "-old", "\\ No newline at end of file", "+new", "\\ No newline at end of file",
    "diff --git a/added.ts b/added.ts", "new file mode 100644", "--- /dev/null", "+++ b/added.ts",
    "@@ -0,0 +1 @@", "+first",
    "diff --git a/old.ts b/old.ts", "deleted file mode 100644", "--- a/old.ts", "+++ /dev/null",
    "@@ -1 +0,0 @@", "-gone", "",
  ].join("\r\n"), "changes.diff");
  expect(review).toMatchObject({
    additions: 4, deletions: 3, files: [
      { path: "src/file one.ts", startLine: 3, kind: "Modified", additions: 3, deletions: 2 },
      { path: "added.ts", kind: "Added", additions: 1, deletions: 0 },
      { path: "old.ts", kind: "Deleted", additions: 0, deletions: 1 },
    ],
  });
  if ("files" in review) {
    expect(review.files[0].patch).toContain("--- header\n+++ value");
    expect(review.files[0].patch).not.toContain("added.ts");
    expect(review.files[1].patch).toContain("@@ -0,0 +1 @@\n+first\n");
    expect(review.files[2].patch).not.toContain("\r");
  }
});

it("reads ordinary diff -u snapshots, timestamps and hunk-only patches", () => {
  expect(parsePatch("\uFEFF--- old file\t2025-01-01\n+++ new file\t2025-01-02\n@@ -1 +1 @@\n-a\n+b\n--- /dev/null\n+++ next\n@@ -0,0 +1 @@\n+c", "work.patch")).toMatchObject({
    files: [{ path: "new file", oldPath: "old file" }, { path: "next", kind: "Added" }], additions: 2, deletions: 1,
  });
  expect(parsePatch("@@ -1 +1 @@\n-a\n+b\n", "notes/file.go.diff")).toMatchObject({ files: [{ path: "file.go" }] });
});

it("decodes Git byte escapes and preserves renames, copies, binary and mode-only records", () => {
  const review = parsePatch([
    'diff --git "a/\\303\\251.txt" "b/\\303\\251.txt"',
    '--- "a/\\303\\251.txt"', '+++ "b/\\303\\251.txt"', "@@ -1 +1 @@", "-left", "+right",
    "diff --git a/old file b/new file", "similarity index 100%", "rename from old file", "rename to new file",
    "diff --git a/a/file b/b/file", "copy from a/file", "copy to b/file",
    "diff --git a/icon.png b/icon.png", "Binary files a/icon.png and b/icon.png differ",
    "diff --git a/new image.jpg b/new image.jpg", "new file mode 100644", "GIT binary patch", "literal 4", "A8f",
    "diff --git a/tool.sh b/tool.sh", "old mode 100644", "new mode 100755",
    "diff --git a/empty b/empty", "deleted file mode 100644", "index e69de29..0000000",
  ].join("\n"), "report.diff");
  expect(review).toMatchObject({
    additions: 1, deletions: 1, files: [
      { path: "é.txt" }, { kind: "Renamed", oldPath: "old file", path: "new file" },
      { kind: "Copied", oldPath: "a/file", path: "b/file" }, { path: "icon.png", binary: true },
      { path: "new image.jpg", binary: true, kind: "Added" }, { path: "tool.sh", kind: "Modified" },
      { path: "empty", kind: "Deleted" },
    ],
  });
});

it.each([
  "not a patch", "--- a/a\n+++ b/a\n", "@@ -1 +1 @@\n-old", "@@ -0,0 +1 @@\n-removed\n+unexpected",
  "@@ -1 +1 @@\n-old\n+new\n+extra", "diff --cc merge\n@@@ invalid",
  "diff --git a/a b/a\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/b b/b\n@@ -2,5 +2 @@\n-x",
])("keeps malformed patches out of the viewer (%s)", (input) => {
  expect(parsePatch(input, "bad.diff")).toMatchObject({ error: expect.stringContaining("Incomplete") });
});

it("bounds rendering, handles empty output and reports oversized patches", () => {
  expect(parsePatch("", "empty.diff")).toEqual({ files: [], additions: 0, deletions: 0 });
  expect(parsePatch("@@ -0,0 +1 @@\n+" + "a".repeat(20000), "long.diff")).toMatchObject({ files: [{ tooLarge: true }] });
  expect(parsePatch("\n".repeat(100_001), "big.diff")).toHaveProperty("error");
  expect(parsePatch("diff --git " + "x".repeat(40000), "big.diff")).toHaveProperty("error");
  expect(parsePatch("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n".repeat(1001), "big.diff")).toHaveProperty("error");
});
