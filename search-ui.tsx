import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useBbNavigate, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { KnowledgeEntry, rpcContract } from "./contracts.js";
import type { SearchHit, SearchResult } from "./search-contracts.js";
import { openSearchMessage } from "./search-navigation.js";
import { firstMatch } from "./search-words.js";
import { Button } from "./components/ui/button.js";
import { Icon } from "./components/ui/icon.js";
import { ErrorNotice, Row, Section, useTaskChat } from "./desk-ui.js";
import { withThread } from "./desk-routes.js";
import { isLiveTask, taskStatusNames, type TaskStatus } from "./task-status.js";

// Keep a return-to-search draft in this window only, never in routes, telemetry,
// browser storage, settings, exports or the repository.
let draft = "";
const listeners = new Set<(target: HTMLElement) => void>();
export const recallSearch = () => draft;
export function rememberSearch(query: string) { draft = query.slice(0, 300); }
/** Hand a query to the panel, for example text selected in a chat. A target
 * names a page that is already open; other split panes keep their own search. */
export function prepareSearch(query?: string, target?: HTMLElement) {
  if (query !== undefined) rememberSearch(query);
  if (target) for (const listener of listeners) listener(target);
}
export function onPrepareSearch(listener: (target: HTMLElement) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function SearchHighlight({ text }: { text: string }) {
  return <>{text.split("\u0001").map((part, i) => {
    if (i === 0) return part;
    const end = part.indexOf("\u0002");
    return <span key={i}><mark className="rounded bg-yellow-400/25 text-foreground">{end < 0 ? part : part.slice(0, end)}</mark>{end < 0 ? "" : part.slice(end + 1)}</span>;
  })}</>;
}

/** Saved notes are long documents. Show the part that mentions the query. */
export function noteExcerpt(body: string, query: string, size = 200) {
  const text = body.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "").replace(/[#*_`>|]+/g, " ").replace(/\s+/g, " ").trim();
  const start = Math.max(0, firstMatch(text, query) - Math.floor(size / 3));
  return `${start ? "… " : ""}${text.slice(start, start + size).trim()}${start + size < text.length ? " …" : ""}`;
}

/** One entry per task. A task that matches by its own title or summary comes
 * first, then tasks that only mention the words in a chat or an older record. */
export function groupHits(tasks: SearchHit[], everything: SearchHit[]) {
  const mentions = new Map<string, SearchHit[]>();
  for (const hit of everything) if (hit.kind !== "task") mentions.set(hit.taskId, [...mentions.get(hit.taskId) ?? [], hit]);
  const direct = new Set(tasks.map(hit => hit.taskId)), live = (hit: SearchHit) => Number(isLiveTask(hit.taskStatus));
  return {
    // Work in progress first, then closed tasks. Each part keeps its ranking.
    tasks: [...tasks].sort((a, b) => live(b) - live(a)).map(hit => ({ hit, mentions: mentions.get(hit.taskId) ?? [] })),
    mentioned: [...mentions].filter(([id]) => !direct.has(id)).map(([, hits]) => hits),
  };
}
// The index keeps the task ID searchable at the start of its text.
const withoutId = (snippet: string) => snippet.replace(/^[\u0001\u0002]?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}[\u0001\u0002]?\s*/i, "");

type Notes = { entries: KnowledgeEntry[]; total: number; nextOffset: number | null };
type Found = { query: string; tasks: SearchResult; mentions: SearchResult; notes: Notes };
const statusName = (status: string) => taskStatusNames[status as TaskStatus] ?? status;
const day = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));

export function SearchResults({ query, threadId }: { query: string; threadId?: string }) {
  const rpc = useRpc<typeof rpcContract>(), navigate = useBbNavigate(), chat = useTaskChat();
  const [found, setFound] = useState<Found | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(true);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    setBusy(true);
    try {
      const [tasks, mentions, notes] = await Promise.all([rpc.call("search", { query, scope: "tasks" }), rpc.call("search", { query, scope: "all" }), rpc.call("knowledge", { query, offset: 0 })]);
      if (generation.current === version) { setFound({ query, tasks, mentions, notes }); setError(null); }
    } catch { if (generation.current === version) setError("Could not search. Try again."); }
    finally { if (generation.current === version) setBusy(false); }
  }, [rpc, query]);
  useEffect(() => {
    // Keep earlier results on screen while typing. A new query replaces them.
    const timer = setTimeout(() => void refresh(), 200);
    return () => { clearTimeout(timer); generation.current++; };
  }, [refresh]);
  useRealtime("search-changed", refresh);
  async function more(kind: "tasks" | "mentions" | "notes") {
    if (!found || busy) return;
    const version = generation.current, offset = found[kind].nextOffset;
    if (offset === null) return;
    setBusy(true);
    try {
      if (kind === "notes") {
        const next = await rpc.call("knowledge", { query: found.query, offset });
        if (generation.current === version) setFound({ ...found, notes: { ...next, entries: [...found.notes.entries, ...next.entries] } });
      } else {
        const next = await rpc.call("search", { query: found.query, scope: kind === "tasks" ? "tasks" : "all", offset });
        if (generation.current === version) setFound({ ...found, [kind]: { ...next, hits: [...found[kind].hits, ...next.hits] } });
      }
    } catch { if (generation.current === version) setError("Could not load more results. Try again."); }
    finally { if (generation.current === version) setBusy(false); }
  }
  const openTask = (id: string) => navigate.toPluginPanel("desk", { subPath: withThread(id, threadId) });
  function openHit(hit: SearchHit) {
    if (hit.threadId && hit.sequence !== null) void openSearchMessage(hit.threadId, hit.sequence, navigate).catch((cause: Error) => toast.error(cause.message));
    else if (hit.threadId) navigate.toThread(hit.threadId);
    else openTask(hit.taskId);
  }
  const { tasks, mentioned } = groupHits(found?.tasks.hits ?? [], found?.mentions.hits ?? []), state = found?.mentions.state;
  const nothing = found && !tasks.length && !mentioned.length && !found.notes.entries.length;
  const incomplete = state && (state.pending > 0 || state.unavailableThreads > 0);
  const moreButton = (kind: "tasks" | "mentions" | "notes") => found?.[kind].nextOffset != null && <li className="px-4 py-2"><Button size="sm" variant="ghost" disabled={busy} onClick={() => void more(kind)}>Show more</Button></li>;
  return <div data-c247-results={found && !busy ? found.query : ""} className="h-full min-h-0 overflow-y-auto"><div className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
    <h1 className="sr-only">Search results</h1>
    <ErrorNotice error={error} retry={() => void refresh()} />
    <p role="status" className="sr-only">{busy ? "Searching…" : found ? `${found.tasks.total} tasks, ${found.mentions.total - found.tasks.total} mentions, ${found.notes.total} notes` : ""}</p>
    {!found && !error && <p className="py-16 text-center text-sm text-muted-foreground">Searching…</p>}
    {nothing && <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Nothing found for “{found.query}”{incomplete ? " in the text indexed so far" : ""}. Try fewer words, or put an exact phrase in quotes.</p>}
    {tasks.length > 0 && <Section title="Tasks" count={found!.tasks.total}>{tasks.map(({ hit, mentions }) => <Row key={hit.id} result label={hit.taskTitle} title={<SearchHighlight text={hit.titleMatch || hit.taskTitle} />} open={() => openTask(hit.taskId)}
      line={hit.snippet && <p className="line-clamp-2"><SearchHighlight text={withoutId(hit.snippet)} /></p>} meta={statusName(hit.taskStatus)}
      actions={<Button data-c247-ux-action="chat-open" size="sm" variant="ghost" aria-label="Open chat" aria-description={hit.taskTitle} disabled={Boolean(chat.openingTask)} onClick={() => void chat.openChat(hit.taskId, true)}><Icon name="MessageSquare" aria-hidden="true" />{chat.openingTask === hit.taskId ? "Opening…" : "Chat"}</Button>}>
      {mentions.length > 0 && <Mentions hits={mentions} open={openHit} shown={0} />}</Row>)}{moreButton("tasks")}</Section>}
    {mentioned.length > 0 && <Section title="Mentioned in">{mentioned.map(hits => <Row key={hits[0].taskId} result label={hits[0].taskTitle} title={hits[0].taskTitle} open={() => openTask(hits[0].taskId)} meta={statusName(hits[0].taskStatus)}><Mentions hits={hits} open={openHit} shown={2} /></Row>)}</Section>}
    {found?.mentions.nextOffset != null && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void more("mentions")}>Show more mentions</Button>}
    {found && found.notes.entries.length > 0 && <Section title="Notes" count={found.notes.total}>{found.notes.entries.map(entry => <Row key={entry.id} result label={entry.title} title={entry.title} open={() => navigate.toPluginPanel("desk", { subPath: withThread(`knowledge/${entry.id}`, threadId) })}
      line={<p className="line-clamp-2">{noteExcerpt(entry.body, found.query)}</p>} />)}{moreButton("notes")}</Section>}
    {incomplete && <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-muted-foreground">
      {state.pending > 0 && <span role="status">Some chats are still being indexed. More results may appear.</span>}
      {state.unavailableThreads > 0 && <span role="status">{state.unavailableThreads} {state.unavailableThreads === 1 ? "chat" : "chats"} could not be read. Any saved text remains searchable.</span>}
      {state.unavailableThreads > 0 && <Button variant="ghost" size="sm" onClick={async () => { try { await rpc.call("searchRetry", {}); await refresh(); } catch { setError("Could not retry indexing. Try again."); } }}>Retry indexing</Button>}
    </div>}
  </div></div>;
}

function Mentions({ hits, open, shown }: { hits: SearchHit[]; open: (hit: SearchHit) => void; shown: number }) {
  const [all, setAll] = useState(false), rest = hits.length - shown;
  return <ul className="space-y-1 px-2 pb-3">{(all ? hits : hits.slice(0, shown)).map(hit => <li key={hit.id}><button type="button" data-c247-ux-action="chat-open" aria-label={`${hit.threadId ? hit.sequence !== null ? "Open message" : "Open chat" : "Open task"}: ${hit.label}`} onClick={() => open(hit)} className="w-full rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="text-xs text-muted-foreground">{hit.label}{hit.at ? ` · ${day(hit.at)}` : ""}</span>
      <span className="line-clamp-2 whitespace-pre-wrap break-words text-sm leading-relaxed"><SearchHighlight text={hit.snippet} /></span>
    </button></li>)}{!all && rest > 0 && <li><Button size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground" onClick={() => setAll(true)}>{shown ? `${rest} more here` : `${rest} ${rest === 1 ? "mention" : "mentions"} in chats and history`}</Button></li>}</ul>;
}
