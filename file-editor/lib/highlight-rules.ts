import { z } from "zod";

// Match only a single DNS label. Bound the number of simple repetitions and
// exclude groups, alternation and backreferences in user-supplied patterns.
const subdomain = z.string().min(1).max(96).refine(source => {
  if (!/^(?:[a-z0-9-]|\[[a-z0-9-]+\]|[+*?])+$/i.test(source) || (source.match(/[+*?]/g)?.length ?? 0) > 2) return false;
  try { new RegExp(`^${source}$`, "i"); return true; } catch { return false; }
});

const name = z.string().trim().min(1).max(128).regex(/^[^\u0000-\u001f\u007f]+$/);
const hostMatch = z.object({
  httpsDomains: z.array(z.string().max(253).regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i)).min(1).max(12),
  subdomain,
  checkQuery: z.object({ name, separator: z.string().regex(/^[_.-]$/).optional() }).strict().optional(),
}).strict();

const rules = z.array(z.object({
  file: name.regex(/^[^/\\]+\.jsonc?$/i),
  containers: z.array(z.union([z.literal(""), name])).min(1).max(12).default([""]),
  field: name,
  match: z.union([z.string().min(1).max(256), hostMatch]),
  color: z.enum(["blue", "green", "amber", "red", "purple"]),
  label: name,
}).strict()).max(24);

export type HighlightRule = z.infer<typeof rules>[number];

function parse(value: string) {
  return value.trim() ? rules.parse(JSON.parse(value)) : [];
}

export const jsonHighlightsSetting = z.string().max(8192).refine(value => {
  try { parse(value); return true; } catch { return false; }
}, "Check the JSON highlight rules. Use a file name, field, match, color and label.");

export function highlightsForFile(path: string, value: unknown): HighlightRule[] {
  if (typeof value !== "string" || !value || value.length > 8192 || !/\.jsonc?$/i.test(path)) return [];
  const file = path.split(/[\\/]/).at(-1)!.toLowerCase();
  try { return parse(value).filter(rule => rule.file.toLowerCase() === file); }
  catch { return []; } // Invalid settings must not block opening or saving files.
}
