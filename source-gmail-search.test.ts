import { expect, it } from "vitest";
import { gmailResultEstimate, gmailSearchBefore, gmailSearchRanges } from "./source-gmail-search.js";

it.each([
  ["2026-12-01T11:00:12Z", "2026-12-01T15:00:10Z", ["after:2026/12/01 before:2026/12/02"]],
  ["2026-12-01T01:00:00Z", "2026-12-01T04:00:00Z", ["after:2026/11/30 before:2026/12/01", "after:2026/12/01 before:2026/12/02"]],
  ["2026-07-01T08:03:00Z", "2026-07-02T00:01:00Z", ["after:2026/06/30 before:2026/07/01", "after:2026/07/01 before:2026/07/02", "after:2026/07/02 before:2026/07/03"]],
  ["2026-12-31T23:59:00Z", "2027-01-01T00:00:00Z", ["after:2026/12/31 before:2027/01/01", "after:2027/01/01 before:2027/01/02"]],
] as const)("covers the exact interval with consecutive calendar days: %s to %s", (since, until, queries) => {
  expect([...gmailSearchRanges(since, until)]).toEqual(queries);
});

it("keeps PR context searches bounded by a supported exclusive date", () => {
  expect(gmailSearchBefore("2026-12-31T15:00:00Z")).toBe("before:2027/01/01");
});

it("accepts nonnegative integer count estimates without treating malformed values as coverage", () => {
  expect(["9950", 50, "0"].map(gmailResultEstimate)).toEqual([9950, 50, 0]);
  for (const value of [undefined, null, "", "unknown", "50+", -1, 1.5, {}, true]) expect(gmailResultEstimate(value)).toBeUndefined();
});
