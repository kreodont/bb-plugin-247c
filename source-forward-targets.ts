import type { z } from "zod";
import type { Repository } from "./repository.js";
import type { forwardTargets } from "./source-forward-contracts.js";
import type { ForwardMessage } from "./source-forward-messages.js";
import { isLiveTask } from "./task-status.js";
import { sourceUrl } from "./task-sources.js";
import type { SyncCandidate } from "./contracts.js";

type Destination = { id: string; title: string; revision: number; status: "open" | "waiting" | "done" | "archived"; url: string | null };
type Live = Destination & { status: "open" | "waiting" };

function destinations(repo: Repository) {
  return repo.db.prepare(`SELECT t.id,t.title,t.revision,t.status,p.url FROM tasks t
    LEFT JOIN task_source_preferences p ON t.id=p.task_id ORDER BY t.updated_at DESC,t.id`).all() as Destination[];
}

// Task names are visible in the user's picker, never returned as a directory to a worker.
export function listForwardTargets(repo: Repository, { origin, query, offset, suggestedId }: z.infer<typeof forwardTargets.input>) {
  const words = query.toLowerCase().trim().split(/\s+/);
  const rows = destinations(repo).filter((row): row is Live => isLiveTask(row.status) && row.id !== origin &&
    words.every(word => (row.title + " " + row.id + " " + (row.url ?? "")).toLowerCase().includes(word)));
  if (suggestedId) rows.sort((a, b) => Number(b.id === suggestedId) - Number(a.id === suggestedId));
  const items = rows.slice(offset, offset + 30).map(({ id, title, status, revision, url }) => {
    const sameName = rows.some(row => row.id !== id && row.title.trim().toLowerCase() === title.trim().toLowerCase());
    const link = sourceUrl(url);
    const detail = sameName ? [link && ticket(link), "#" + id.slice(0, 8)].filter(Boolean).join(" · ") : undefined;
    return { id, title, status, revision, ...(detail ? { detail } : {}) };
  });
  return { items, nextOffset: offset + items.length < rows.length ? offset + items.length : null };
}

const issue = /(?<![A-Za-z0-9_-])[A-Z][A-Z0-9_]{1,30}-[1-9]\d*(?![A-Za-z0-9_-])/g;
function ticket(url: URL) {
  if (url.protocol !== "https:" || url.port) return null;
  const path = url.pathname;
  if (/(^|\.)clickup\.com$/.test(url.hostname)) {
    const id = /^\/t\/(?:\d+\/)?([a-z0-9_-]+)\/?$/i.exec(path)?.[1];
    if (id) return "clickup:" + id;
  }
  if (url.hostname.endsWith(".atlassian.net") && /^\/browse\/[A-Z][A-Z0-9_]*-\d+\/?$/i.test(path))
    return url.hostname + path.toUpperCase().replace(/\/$/, "");
  if (url.hostname === "github.com" && /^\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*\/?$/.test(path))
    return url.hostname + path.toLowerCase().replace(/\/$/, "");
  return null;
}

function references(text: string) {
  const result = new Set<string>();
  const rest = text.replaceAll("\\/", "/").replace(/https?:\/\/[^\s<>"'\\]+/gi, raw => {
    const url = sourceUrl(raw.replace(/[.,;:!?)\]}]+$/, ""));
    const ref = url && ticket(url);
    if (ref) result.add(ref);
    return " ";
  });
  for (const match of rest.matchAll(issue)) result.add(match[0]);
  return result;
}

function exactHint(hint: string) {
  const url = sourceUrl(hint);
  if (url) return ticket(url);
  return hint.match(issue)?.[0] === hint ? hint : null;
}

// The same conversation can cover several projects. Only evidence in each
// selected message can authorize automatic routing. A worker hint can veto it.
export function resolveForwardTarget(repo: Repository, origin: SyncCandidate, messages: ForwardMessage[], hint?: string) {
  const rows = destinations(repo);
  const owners = new Map<string, Set<string>>();
  for (const row of rows) {
    const url = sourceUrl(row.url);
    const key = row.title.trim().match(/^\[?([A-Z][A-Z0-9_]{1,30}-[1-9]\d*)(?=$|[\s\]:])/u)?.[1];
    for (const ref of [key, url && ticket(url)]) {
      if (!ref) continue;
      const ids = owners.get(ref) ?? new Set<string>();
      ids.add(row.id);
      owners.set(ref, ids);
    }
  }
  function unique(refs: Set<string>) {
    if (!refs.size) return null;
    const ids = new Set<string>();
    for (const ref of refs) {
      const match = owners.get(ref);
      if (match?.size !== 1) return null;
      ids.add([...match][0]);
    }
    const row = ids.size === 1 ? rows.find(r => ids.has(r.id)) : null;
    return row && isLiveTask(row.status) && row.id !== origin.resultTaskId ? row : null;
  }
  const hintRef = hint && exactHint(hint);
  const suggested = hintRef ? unique(new Set([hintRef])) : null;
  const signals = messages.map(m => references(m.citations.map(c => c.url + "\n" + c.quote).join("\n")));
  const cited = unique(new Set(signals.flatMap(s => [...s])));
  const verified = cited && signals.every(s => s.size > 0) && (!hint || suggested?.id === cited.id) ? cited : null;
  return { suggestedId: suggested?.id ?? cited?.id ?? null, verified };
}
