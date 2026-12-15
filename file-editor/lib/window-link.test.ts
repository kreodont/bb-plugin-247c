import { expect, it } from "vitest";
import { localMac, storagePatch, windowLink } from "./window-link.js";

const path = "/home/team/thread-storage/thr_one/files/review (1).diff";
const href = "file:///home/team/thread-storage/thr_one/files/review%20(1).diff";

it("handles BB's absolute patch anchors including encoded paths and bare reports", () => {
  expect(windowLink(href + "#L23")).toEqual({ path, threadId: "thr_one", line: 23 });
  expect(windowLink(href)).toEqual({ path, threadId: "thr_one", line: null });
  expect(windowLink(href.replace(".diff", "%23more.PATCH") + "#L1")).toMatchObject({
    path: path.replace(".diff", "#more.PATCH"), line: 1,
  });
  expect(storagePatch(path, 1)).toEqual(windowLink(href + "#L1"));
});

it.each([
  href + "#L2-L4", href + "#L0", href + "#L100001", href + "#other", href + "?viewer=external",
  href + ".txt", href.replace("file:", "https:"), href.replace("file:///", "file://machine/"),
  href.replace("file:///", "file:////"), href.replace("files", "%2e%2e"), href.replace("files", "a%2fb"),
  href.replace("files", "%00"), href.replace("files", "%5c"), href.replace("files", "%bad"), href.replace("thr_one", "bad"),
  "file:///work/elsewhere.diff#L2", "file:///work/thread-storage/thr_one/../thr_two/x.diff", "/tmp/file.diff",
])("keeps ordinary, ambiguous or malformed targets with BB (%s)", value => {
  expect(windowLink(value)).toBeNull();
});

it("limits native launches to local Macs", () => {
  expect(localMac("MacIntel", "127.0.0.1")).toBe(true);
  expect(localMac("MacIntel", "localhost")).toBe(true);
  expect(localMac("MacIntel", "[::1]")).toBe(true);
  expect(localMac("MacIntel", "remote.example")).toBe(false);
  expect(localMac("Win32", "localhost")).toBe(false);
});
