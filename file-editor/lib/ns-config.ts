import { parseTree, type ParseError } from "jsonc-parser";
import type { editor } from "monaco-editor";

type Environment = "sandbox" | "production";

// A profile name is editable. Only the account-specific host and a matching
// account ID (when present) identify the environment. Never expose the URL.
function environment(endpoint: string): Environment | undefined {
  let url: URL;
  try { url = new URL(endpoint); } catch { return; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return;
  const account = /^([a-z0-9-]+)\.(?:extforms|app)\.netsuite\.com$/.exec(url.hostname)?.[1];
  if (!account) return;
  for (const [key, value] of url.searchParams) {
    if (key.toLowerCase() === "compid" && value.toLowerCase().replaceAll("_", "-") !== account) return;
  }
  if (/^[a-z0-9]+-sb\d*$/.test(account)) return "sandbox";
  if (/^\d+$/.test(account)) return "production";
}

// Keep the original offsets, including duplicate profiles and snippets pasted
// without the outer braces. Do not retain parsed credentials in decorations.
export function configDecorations(model: editor.ITextModel): editor.IModelDeltaDecoration[] {
  if (model.getValueLength() > 1024 * 1024) return [];
  const text = model.getValue();
  const prefix = /^\s*"/.test(text) ? 1 : 0;
  const input = prefix ? `{${text}}` : text;
  const errors: ParseError[] = [];
  const root = parseTree(input, errors, { allowTrailingComma: true });
  if (root?.type !== "object") return [];
  const entries = (root.children ?? []).flatMap(property => {
    const [key, value] = property.children ?? [];
    return key?.value === "environments" ? value?.children ?? [] : [property];
  });
  const result: editor.IModelDeltaDecoration[] = [];
  let nextError = 0;
  for (const entry of entries) {
    const object = entry.children?.[1];
    if (entry.type !== "property" || object?.type !== "object") continue;
    const end = object.offset + object.length;
    // Error recovery can synthesize a closing brace or repair a broken URL.
    // Skip only the unfinished profile while the user is editing it.
    while (errors[nextError]?.offset < entry.offset) nextError++;
    if (end > text.length + prefix || input[end - 1] !== "}" || errors[nextError]?.offset < end) continue;
    const fields = object.children?.filter(field => field.children?.[0]?.value === "endpointUrl");
    const endpoint = fields?.length === 1 ? fields[0].children?.[1] : undefined;
    if (endpoint?.type !== "string") continue;
    const kind = environment(endpoint.value);
    if (!kind) continue;

    const start = model.getPositionAt(entry.offset - prefix);
    const finish = model.getPositionAt(end - prefix);
    // A compact file can put both environments on the same line.
    const whole = model.getLineFirstNonWhitespaceColumn(start.lineNumber) === start.column &&
      /^\s*,?\s*$/.test(model.getLineContent(finish.lineNumber).slice(finish.column - 1));
    const className = `c247-ns-${kind}`;
    result.push({
      range: {
        startLineNumber: start.lineNumber, startColumn: start.column,
        endLineNumber: finish.lineNumber, endColumn: finish.column,
      },
      options: {
        className, isWholeLine: whole,
        ...(whole && {
          linesDecorationsClassName: `${className}-edge`,
          linesDecorationsTooltip: kind === "sandbox" ? "NetSuite sandbox" : "NetSuite production",
        }),
      },
    });
  }
  return result;
}

export function highlightNsConfig(editor: editor.IStandaloneCodeEditor, path: string) {
  if (!/(?:^|[\\/])ns-config\.json$/i.test(path)) return;
  // Scope decorations to the normal editor. Compare uses red/green for diffs.
  const highlights = editor.createDecorationsCollection();
  const refresh = () => {
    const model = editor.getModel();
    try {
      highlights.set(model ? configDecorations(model) : []);
    } catch {
      // Broken or excessively nested input must stay editable.
      highlights.clear();
    }
  };
  refresh();
  const changes = editor.onDidChangeModelContent(refresh);
  return () => {
    changes.dispose();
    highlights.clear();
  };
}
