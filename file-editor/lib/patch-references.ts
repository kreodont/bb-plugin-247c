import type { PatchReport } from "../contracts.js";

export type PatchTarget = {
  path: string;
  relativePath: string;
  file: string;
  line: number;
};

function valid(path: string) {
  return path.length <= 4096 && !/[:\\\x00-\x1f]/.test(path) &&
    path.split("/").every(part => part && part !== "." && part !== "..");
}

function revisions(text: string) {
  return text.toLowerCase().match(/\b[0-9a-f]{7,64}\b/g) ?? [];
}

// A worker can name a whole path, a package-relative suffix or a basename.
// Never choose arbitrarily between two reports or two files of the same name.
export function patchReferences(reports: PatchReport[]) {
  const names = new Map<string, { label: string; target: PatchTarget }[]>();
  const versions = reports.map(report => ({
    path: report.path, ids: revisions(report.relativePath.replaceAll("_", "-")),
  }));
  for (const report of reports) {
    for (const file of report.files) {
      const target = { path: report.path, relativePath: report.relativePath, file: file.path, line: file.startLine };
      for (const label of [file.path, file.oldPath]) {
        if (!label || !valid(label)) continue;
        const name = label.split("/").pop()!;
        const group = names.get(name) ?? [];
        group.push({ label, target });
        names.set(name, group);
      }
    }
  }

  return (text: string, context: () => string[]) => {
    const path = text.replace(/^\.\//, "").replace(/:\d+(?::\d+)?$/, "");
    if (!valid(path)) return [];
    const group = names.get(path.split("/").pop()!);
    if (!group) return [];
    const found = new Set<PatchTarget>();
    for (const { label, target } of group) {
      if (label === path || label.endsWith("/" + path)) found.add(target);
    }
    if (!found.size) return [];
    for (const part of context()) {
      const hashes = revisions(part);
      if (!hashes.length) continue;
      const mentioned = versions.filter(({ ids }) => ids.some(id =>
        hashes.some(hash => id.startsWith(hash) || hash.startsWith(id))));
      if (mentioned.length) return [...found].filter(item => mentioned.some(report => report.path === item.path));
      // Avoid silently using an older diff when the requested commit is missing.
      // Short decimal issue numbers and ordinary words are weak evidence.
      if (hashes.some(id => id.length >= 10 || (/[a-f]/.test(id) && /\d/.test(id)))) return [];
    }
    return [...found];
  };
}
