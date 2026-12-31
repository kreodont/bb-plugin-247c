import type { editor } from "monaco-editor";
import { expect, it, vi } from "vitest";
import { highlightJson, jsonDecorations } from "./json-highlights.js";
import { highlightsForFile, jsonHighlightsSetting, type HighlightRule } from "./highlight-rules.js";

const active: HighlightRule = {
  file: "jobs.json", containers: ["", "queue"], field: "state", match: "active", label: "Active", color: "blue",
};
const blocked: HighlightRule = { ...active, match: "blocked", label: "Blocked", color: "amber" };
const byState = [active, blocked];
const byHost: HighlightRule = {
  file: "servers.jsonc", containers: ["nodes"], field: "link", label: "Build node", color: "purple",
  match: { httpsDomains: ["ci.example.org", "ci.example.net"], subdomain: "build-[0-9]+", checkQuery: { name: "node", separator: "_" } },
};

function model(text: string) {
  const lines = text.split(/\r?\n/);
  return {
    getValue: () => text,
    getValueLength: () => text.length,
    getPositionAt(offset: number) {
      const prefix = text.slice(0, offset).split(/\r?\n/);
      return { lineNumber: prefix.length, column: prefix.at(-1)!.length + 1 };
    },
    getLineContent: (n: number) => lines[n - 1],
    getLineFirstNonWhitespaceColumn: (n: number) => lines[n - 1].search(/\S/) + 1,
  } as editor.ITextModel;
}
const marks = (text: string, rules = byState) => jsonDecorations(rules)(model(text));
const hostMarks = (link: string) => marks(JSON.stringify({ nodes: { first: { link } } }), [byHost]);

it("is opt-in and filters rules by exact file name on native and remote paths", () => {
  const config = JSON.stringify([...byState, byHost]);
  for (const empty of ["", " ", "[]", "broken", undefined, false]) expect(highlightsForFile("jobs.json", empty)).toEqual([]);
  for (const path of ["jobs.json", "/tmp/jobs.json", "C:\\work\\JOBS.JSON"]) expect(highlightsForFile(path, config)).toEqual(byState);
  for (const path of ["other.json", "/tmp/other-jobs.json", "jobs.json.old", "/jobs.json/other.json"]) {
    expect(highlightsForFile(path, config)).toEqual([]);
  }
  expect(highlightsForFile("servers.jsonc", config)).toEqual([byHost]);
  expect(jsonHighlightsSetting.safeParse(config).success).toBe(true);
});

it("rejects malformed, oversized and executable-looking rules without exposing private data", () => {
  for (const invalid of [
    { ...active, file: "dir/jobs.json" }, { ...active, field: "" }, { ...active, label: "unsafe\nmessage" },
    { ...active, color: "custom css" }, { ...active, run: "action" }, { ...active, match: {} },
    ...[".*", "([a-z]+)+", "[z-a]", "[a-z]+a+b+", "build|node", "\\1"].map(subdomain => ({
      ...active, match: { httpsDomains: ["example.org"], subdomain },
    })),
  ]) {
    const raw = JSON.stringify([active, invalid]);
    expect(jsonHighlightsSetting.safeParse(raw).success).toBe(false);
    expect(highlightsForFile("jobs.json", raw)).toEqual([]);
  }
  expect(jsonHighlightsSetting.safeParse(JSON.stringify(Array(25).fill(active))).success).toBe(false);
  expect(jsonHighlightsSetting.safeParse(" ".repeat(8193)).success).toBe(false);
});

it("applies configured value colors to complete entries without copying text into decorations", () => {
  const source = JSON.stringify({
    queue: { first: { state: "active", note: `} "state": "blocked"` }, second: { state: "blocked" } },
    notes: { nested: { state: "active" } }, third: { state: "inactive" },
  }, null, 2).replaceAll("\n", "\r\n");
  const result = marks(source);
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({
    range: { startLineNumber: 3, endLineNumber: 6 },
    options: { className: "c247-json-highlight c247-json-blue", isWholeLine: true, linesDecorationsTooltip: "Active" },
  });
  expect(result[1]).toMatchObject({
    range: { startLineNumber: 7, endLineNumber: 9 },
    options: { className: "c247-json-highlight c247-json-amber", isWholeLine: true, linesDecorationsTooltip: "Blocked" },
  });
  expect(JSON.stringify(result)).not.toMatch(/first|second|note|state/);
});

it("keeps duplicate pasted entries distinct, with trailing commas and optional outer braces", () => {
  const source = `  "same": { "state": "active", },\n  "same": { "state": "blocked" },`;
  for (const text of [source, `{\n${source}\n},`, `{\n"queue": {\n${source}\n},\n}`]) {
    const result = marks(text);
    expect(result.map(d => d.options.linesDecorationsTooltip)).toEqual(["Active", "Blocked"]);
    expect(result.every(d => d.range.startColumn === 3 && d.options.isWholeLine)).toBe(true);
    expect(result[1].range.startLineNumber).toBe(result[0].range.endLineNumber + 1);
  }
});

it("does not paint an adjacent entry or the container on a shared line", () => {
  const text = JSON.stringify({ queue: { "🧪": { state: "active" }, main: { state: "blocked" } } });
  const result = marks(text);
  expect(result.map(({ range }) => text.slice(range.startColumn - 1, range.endColumn - 1))).toEqual([
    '"🧪":{"state":"active"}', '"main":{"state":"blocked"}',
  ]);
  expect(result.every(d => !d.options.isWholeLine && !d.options.linesDecorationsClassName)).toBe(true);
});

it("matches one HTTPS subdomain and optional normalized query values only in configured containers", () => {
  const link = "https://BUILD-12.ci.example.org/path?NODE=build%5F12";
  expect(hostMarks(link)).toHaveLength(1);
  expect(hostMarks("https://build-3.ci.example.net/")).toHaveLength(1);
  expect(hostMarks("https://build-2.ci.example.org/?node=build-2&node=Build_2")).toHaveLength(1);
  expect(marks(JSON.stringify({ first: { link } }), [byHost])).toEqual([]);
  const text = JSON.stringify({ nodes: { one: { link } } }).replaceAll("/", "\\/");
  expect(marks(text, [byHost])).toHaveLength(1);
});

it.each([
  "", "invalid", "http://build-1.ci.example.org/", "https://build-1.ci.example.org.other.net/",
  "https://someone@build-1.ci.example.org/", "https://build-1.ci.example.org:444/",
  "https://build-1.ci.example.org/?NODE=build_2", "https://build-1.ci.example.org/?node=build_1&node=build_2",
  "https://other-build-1.ci.example.org/", "https://build-1.dev.ci.example.org/",
  "https://build-one.ci.example.org/", "https://build-2.ci.example.org/?node=",
])("keeps unrecognized or contradictory links uncolored (%s)", link => {
  expect(hostMarks(link)).toEqual([]);
});

it("skips ambiguous or malformed entries without dropping other valid entries", () => {
  expect(marks('{"item":{"state":"active","state":"blocked"}}')).toEqual([]);
  expect(marks('{"item":{"state":"active"}}', [active, { ...active, color: "red" }])).toEqual([]);
  expect(marks('{"item":{"state":"active"')).toEqual([]);
  expect(marks('"item":{"state":"active"')).toEqual([]);
  expect(marks("[]")).toEqual([]);
  expect(marks('{"broken":{"state":"ac\\qtive"},"other":{"state":"blocked"}}')).toHaveLength(1);
  expect(marks(" ".repeat(1024 * 1024) + '{"item":{"state":"active"}}')).toEqual([]);
});

it("updates the existing editor after edits and removes the decorations on cleanup", () => {
  const dispose = vi.fn(), clear = vi.fn(), set = vi.fn();
  const subscribe = vi.fn((_refresh: () => void) => ({ dispose }));
  let value = '{\n  "one":{"state":"active"}\n}';
  const surface = {
    createDecorationsCollection: () => ({ set, clear }),
    getModel: () => model(value),
    onDidChangeModelContent: subscribe,
  } as unknown as editor.IStandaloneCodeEditor;
  const close = highlightJson(surface, byState);
  const refresh = subscribe.mock.calls[0][0];
  expect(set.mock.lastCall![0][0].options.linesDecorationsTooltip).toBe("Active");
  value = '{\n  "one":{"state":"blocked"}\n}';
  refresh();
  expect(set.mock.lastCall![0][0].options.linesDecorationsTooltip).toBe("Blocked");
  value = "{}";
  refresh();
  expect(set).toHaveBeenLastCalledWith([]);
  close();
  expect(clear).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
});
