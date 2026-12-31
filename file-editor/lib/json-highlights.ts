import { parseTree, type Node, type ParseError } from "jsonc-parser";
import type { editor } from "monaco-editor";
import type { HighlightRule } from "./highlight-rules.js";

function predicate(match: HighlightRule["match"]) {
  if (typeof match === "string") return (value: string) => value === match;
  const pattern = new RegExp(`^${match.subdomain}$`, "i");
  const domains = new Set(match.httpsDomains.map(domain => domain.toLowerCase()));
  const check = match.checkQuery;
  return (value: string) => {
    let url: URL;
    try { url = new URL(value); } catch { return false; }
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    const dot = url.hostname.indexOf(".");
    const label = url.hostname.slice(0, dot);
    if (dot < 1 || dot > 63 || !domains.has(url.hostname.slice(dot + 1)) || !pattern.test(label)) return false;
    if (check) {
      for (const [key, raw] of url.searchParams) {
        if (key.toLowerCase() !== check.name.toLowerCase()) continue;
        const id = check.separator ? raw.replaceAll(check.separator, "-") : raw;
        if (id.toLowerCase() !== label) return false;
      }
    }
    return true;
  };
}

function compile(rule: HighlightRule) {
  const test = predicate(rule.match);
  return {
    ...rule,
    matches(object: Node) {
      const fields = object.children?.filter(field => field.children?.[0]?.value === rule.field);
      const value = fields?.length === 1 ? fields[0].children?.[1] : undefined;
      return value?.type === "string" && test(value.value);
    },
  };
}

// Keep the original offsets, including duplicate keys and pasted fragments.
// Only palette classes and a configured label belong in decoration metadata.
export function jsonDecorations(rules: HighlightRule[]) {
  const compiled = rules.map(compile);
  const rootRules = compiled.filter(rule => rule.containers.includes(""));
  return (model: editor.ITextModel): editor.IModelDeltaDecoration[] => {
    if (!rules.length || model.getValueLength() > 1024 * 1024) return [];
    const text = model.getValue();
    const prefix = /^\s*"/.test(text) ? 1 : 0;
    const input = prefix ? `{${text}}` : text;
    const errors: ParseError[] = [];
    const root = parseTree(input, errors, { allowTrailingComma: true });
    if (root?.type !== "object") return [];
    const result: editor.IModelDeltaDecoration[] = [];
    let nextError = 0;
    function decorate(entry: Node, candidates: typeof compiled) {
      const object = entry.children?.[1];
      if (entry.type !== "property" || object?.type !== "object") return;
      const end = object.offset + object.length;
      // The parser recovers from syntax errors. Never color a repaired value.
      while (errors[nextError]?.offset < entry.offset) nextError++;
      if (end > text.length + prefix || input[end - 1] !== "}" || errors[nextError]?.offset < end) return;
      const matches = candidates.filter(rule => rule.matches(object));
      if (matches.length !== 1) return;
      const { color, label } = matches[0];
      const start = model.getPositionAt(entry.offset - prefix);
      const finish = model.getPositionAt(end - prefix);
      // A compact file can put different entries on the same line.
      const whole = model.getLineFirstNonWhitespaceColumn(start.lineNumber) === start.column &&
        /^\s*,?\s*$/.test(model.getLineContent(finish.lineNumber).slice(finish.column - 1));
      result.push({
        range: {
          startLineNumber: start.lineNumber, startColumn: start.column,
          endLineNumber: finish.lineNumber, endColumn: finish.column,
        },
        options: {
          className: `c247-json-highlight c247-json-${color}`, isWholeLine: whole,
          ...(whole && { linesDecorationsClassName: `c247-json-edge c247-json-${color}`, linesDecorationsTooltip: label }),
        },
      });
    }
    for (const entry of root.children ?? []) {
      const [key, value] = entry.children ?? [];
      if (value?.type !== "object") continue;
      const nested = compiled.filter(rule => key?.value && rule.containers.includes(key.value));
      if (nested.length) {
        for (const child of value.children ?? []) decorate(child, nested);
      } else if (rootRules.length) decorate(entry, rootRules);
    }
    return result;
  };
}

export function highlightJson(editor: editor.IStandaloneCodeEditor, rules: HighlightRule[]) {
  // Scope decorations to the normal editor. Compare uses its own diff colors.
  const highlights = editor.createDecorationsCollection();
  const decorations = jsonDecorations(rules);
  const refresh = () => {
    const model = editor.getModel();
    try { highlights.set(model ? decorations(model) : []); }
    catch { highlights.clear(); } // Excessively nested input must stay editable.
  };
  refresh();
  const changes = editor.onDidChangeModelContent(refresh);
  return () => {
    changes.dispose();
    highlights.clear();
  };
}
