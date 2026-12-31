import type { editor } from "monaco-editor";
import { expect, it, vi } from "vitest";
import { configDecorations, highlightNsConfig } from "./ns-config.js";

const sandbox = "https://1234567-sb2.extforms.netsuite.com/path?compid=1234567_SB2";
const prod = "https://1234567.extforms.netsuite.com/path?compid=1234567";
const entry = (url: string) => ({ endpointUrl: url, token: "placeholder" });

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
const marks = (text: string) => configDecorations(model(text));

it("tints entire environment blocks by target, ignoring the profile name, default and token", () => {
  const source = JSON.stringify({
    default: "sandbox",
    environments: { sandbox: entry(prod), production: { token: `} "endpointUrl": "${prod}"`, endpointUrl: sandbox } },
    notes: { nested: entry(prod) },
  }, null, 2).replaceAll("\n", "\r\n");
  const result = marks(source);
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({
    range: { startLineNumber: 4, endLineNumber: 7 },
    options: { className: "c247-ns-production", isWholeLine: true, linesDecorationsTooltip: "NetSuite production" },
  });
  expect(result[1]).toMatchObject({
    range: { startLineNumber: 8, endLineNumber: 11 },
    options: { className: "c247-ns-sandbox", isWholeLine: true, linesDecorationsTooltip: "NetSuite sandbox" },
  });
  expect(JSON.stringify(result)).not.toMatch(/placeholder|token|1234567|endpointUrl/);
});

it("keeps duplicate pasted entries distinct, with trailing commas and optional outer braces", () => {
  const source = `  "same": { "endpointUrl": "${sandbox}", },\n  "same": { "endpointUrl": "${prod}" },`;
  for (const text of [source, `{\n${source}\n},`, `{\n"environments": {\n${source}\n},\n}`]) {
    const result = marks(text);
    expect(result.map(d => d.options.className)).toEqual(["c247-ns-sandbox", "c247-ns-production"]);
    expect(result.every(d => d.range.startColumn === 3 && d.options.isWholeLine)).toBe(true);
    expect(result[1].range.startLineNumber).toBe(result[0].range.endLineNumber + 1);
  }
});

it("does not paint an adjacent profile or the container on a shared line", () => {
  const text = JSON.stringify({ environments: { "🧪": entry(sandbox), main: entry(prod) } });
  const result = marks(text);
  expect(result.map(({ range }) => text.slice(range.startColumn - 1, range.endColumn - 1))).toEqual([
    `"🧪":${JSON.stringify(entry(sandbox))}`, `"main":${JSON.stringify(entry(prod))}`,
  ]);
  for (const { options } of result) {
    expect(options.isWholeLine).toBe(false);
    expect(options.linesDecorationsClassName).toBeUndefined();
  }
});

it("accepts HTTPS account hosts with optional, normalized matching account IDs", () => {
  const text = JSON.stringify({
    alpha: entry("https://1234567-SB10.app.netsuite.com/?compId=1234567%5Fsb10"),
    beta: entry("https://1234567.extforms.netsuite.com/"),
  }).replaceAll("/", "\\/");
  expect(marks(text).map(d => d.options.className)).toEqual(["c247-ns-sandbox", "c247-ns-production"]);
});

it.each([
  "", "invalid", "http://1234567-sb1.extforms.netsuite.com/",
  "https://1234567-sb1.extforms.netsuite.com.example.org/",
  "https://1234567-sb1.extforms.netsuite.com@1234567.app.netsuite.com/",
  "https://1234567-sb1.extforms.netsuite.com/?compid=1234567",
  "https://1234567.extforms.netsuite.com/?COMPID=1234567_SB1",
  "https://1234567-rp1.app.netsuite.com/", "https://tstdrv1234567.extforms.netsuite.com/",
  "https://example.org/?compid=1234567_SB1", sandbox + "&COMPID=1234567",
])("keeps unrecognized or contradictory targets neutral (%s)", url => {
  expect(marks(JSON.stringify({ environments: { prod: entry(url), sb1: entry(url) } }))).toEqual([]);
});

it("does not infer an environment from a nested or ambiguous field, or unfinished input", () => {
  expect(marks(`{"prod":{"endpointUrl":"${prod}","endpointUrl":"${sandbox}"}}`)).toEqual([]);
  expect(marks(`{"environments":{"prod":{"notes":{"endpointUrl":"${prod}"}}}}`)).toEqual([]);
  expect(marks(`{"sandbox":{"endpointUrl":"${sandbox}`)).toEqual([]);
  expect(marks(`"sandbox":{"endpointUrl":"${sandbox}"`)).toEqual([]);
  expect(marks("[]")).toEqual([]);
  expect(marks(" ".repeat(1024 * 1024) + JSON.stringify({ abc: entry(prod) }))).toEqual([]);
});

it("clears a malformed target during editing without removing the next complete profile", () => {
  const text = `{"environments":{
    "editing":{"endpointUrl":"https://1234567-\\qsb1.extforms.netsuite.com/"},
    "other":{"endpointUrl":"${prod}"}
  }}`;
  expect(marks(text).map(d => d.options.className)).toEqual(["c247-ns-production"]);
});

it("only decorates ns-config.json, refreshes the same collection on changes and removes it on close", () => {
  const dispose = vi.fn(), clear = vi.fn(), set = vi.fn();
  const subscribe = vi.fn((_refresh: () => void) => ({ dispose }));
  const collection = vi.fn(() => ({ set, clear }));
  let value = JSON.stringify({ profile: entry(prod) });
  const surface = {
    createDecorationsCollection: collection,
    getModel: () => model(value),
    onDidChangeModelContent: subscribe,
  } as unknown as editor.IStandaloneCodeEditor;
  for (const name of ["config.json", "/tmp/other-ns-config.json", "ns-config.json.old", "/ns-config.json/other.json"]) {
    expect(highlightNsConfig(surface, name)).toBeUndefined();
  }
  expect(collection).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
  for (const name of ["ns-config.json", "/tmp/ns-config.json", "C:\\work\\NS-CONFIG.JSON"]) {
    value = JSON.stringify({ profile: entry(prod) });
    const close = highlightNsConfig(surface, name);
    const refresh = subscribe.mock.calls.at(-1)![0];
    expect(set.mock.lastCall![0][0].options.className).toBe("c247-ns-production");
    value = JSON.stringify({ profile: entry(sandbox) });
    refresh();
    expect(set.mock.lastCall![0][0].options.className).toBe("c247-ns-sandbox");
    value = "{}";
    refresh();
    expect(set).toHaveBeenLastCalledWith([]);
    close!();
  }
  expect(collection).toHaveBeenCalledTimes(3);
  expect(clear).toHaveBeenCalledTimes(3);
  expect(dispose).toHaveBeenCalledTimes(3);
});
