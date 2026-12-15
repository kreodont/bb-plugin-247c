// @vitest-environment jsdom
import { expect, it } from "vitest";
import { findMatches } from "./search.js";

it("searches across tokens in patch order and counts shared context once in Split", () => {
  const body = document.createElement("div");
  const host = document.createElement("diffs-container");
  body.append(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <div data-gutter>total</div>
    <div data-content>
      <div data-line="2" data-line-index="1,1"><span>t</span><span>ot</span>al = 1</div>
      <div data-line="3" data-line-index="3,2">Total + TOTAL</div>
    </div>
    <div data-content>
      <div data-line="2" data-line-index="2,1"><span>total</span> = <span>2</span></div>
      <div data-line="3" data-line-index="3,2"><span>Total + </span>TOTAL</div>
    </div>`;
  const original = root.innerHTML;
  const found = findMatches(body, "total");
  expect(found.count).toBe(4);
  expect(found.highlights.map(String)).toEqual(["total", "total", "Total", "Total", "TOTAL", "TOTAL"]);
  expect(found.at(1)[0].startContainer.parentElement?.closest("[data-line]")?.getAttribute("data-line-index")).toBe("2,1");
  expect(found.at(3).map(String)).toEqual(["TOTAL", "TOTAL"]);
  expect(findMatches(body, "otal = 2").at(0).map(String)).toEqual(["otal = 2"]);
  expect(findMatches(body, "TOTAL = 1").at(0).map(String)).toEqual(["total = 1"]);
  expect(root.innerHTML).toBe(original);
});

it("finds literal code and Unicode in Raw without changing the source", () => {
  const body = document.createElement("div");
  const pre = document.createElement("pre");
  pre.textContent = "İ🚀 [test].* + $\\value\n-Σας\n+ΣΑΣ\n";
  body.append(pre);
  expect(findMatches(body, "[test].* + $\\value").at(0).map(String)).toEqual(["[test].* + $\\value"]);
  expect(findMatches(body, "σας").highlights.map(String)).toEqual(["Σας", "ΣΑΣ"]);
  expect(findMatches(body, ".*").count).toBe(1);
  expect(findMatches(body, "").count).toBe(0);
  expect(findMatches(body, "missing").at(0)).toEqual([]);
  expect(pre.childNodes).toHaveLength(1);
});

it("can jump past the background highlight limit in a large Raw file", () => {
  const body = document.createElement("div");
  const pre = document.createElement("pre");
  pre.textContent = "ab".repeat(12_000);
  body.append(pre);
  const found = findMatches(body, "b");
  expect(found.count).toBe(12_000);
  expect(found.highlights.length).toBeLessThan(found.count);
  expect(found.at(11_999)[0].startOffset).toBe(23_999);
});
