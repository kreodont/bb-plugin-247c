import { useCallback, useState } from "react";
import { experimental_FileLink as FileLink, Markdown, useBbNavigate } from "@get-bb/plugin-sdk/app";
import type { KnowledgeEntry } from "./contracts.js";
import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import { BackLink, date, ErrorNotice, useSnapshot } from "./desk-ui.js";
import { useUxRpc } from "./ux-app.js";

function KnowledgeBody({ entry, open }: { entry: KnowledgeEntry; open: boolean }) {
  const [expanded, setExpanded] = useState(open);
  const body = entry.kind === "file" ? entry.body.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "") : entry.body;
  const long = body.length > 1500;
  return <div className="mt-3 space-y-2">
    {long && !expanded ? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{body.slice(0, 600).trimEnd()}…</p> : <Markdown content={body} className="break-words text-sm leading-relaxed" />}
    {long && <Button type="button" variant="ghost" size="sm" className="-ml-3" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "Collapse" : "Read in full"}</Button>}
  </div>;
}

/** Saved notes. A note found through search opens on its own. */
export function KnowledgePage({ entryId }: { entryId?: string }) {
  const rpc = useUxRpc();
  const navigate = useBbNavigate();
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [previousOffsets, setPreviousOffsets] = useState<number[]>([]);
  const load = useCallback(() => rpc.call("knowledge", entryId ? { id: entryId } : { query, offset }), [rpc, entryId, query, offset]);
  const { data, error, refresh } = useSnapshot(load);
  return <div className="h-full min-h-0 overflow-y-auto"><div className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
    <BackLink onClick={() => navigate.toPluginPanel("desk", { subPath: entryId ? "knowledge" : "system" })}>{entryId ? "All notes" : "System"}</BackLink>
    {!entryId && <><div><h1 className="text-xl font-medium">Notes</h1><p className="mt-1 text-sm leading-relaxed text-muted-foreground">Reference documents and knowledge saved from work chats. Agents can use them in any task.</p></div>
    <Input aria-label="Search the knowledge base" placeholder="Find a rule, term or solution" value={query} onChange={(event) => { setQuery(event.target.value); setOffset(0); setPreviousOffsets([]); }} /></>}
    <ErrorNotice error={error} retry={() => void refresh()} />
    {!data ? <p role="status" className="text-sm text-muted-foreground">Opening notes…</p> : !data.entries.length ? <div className="rounded-xl border border-dashed border-border p-8 text-center"><h2 className="font-medium">{query ? "No matches" : entryId ? "This note is no longer available" : "Knowledge will appear after a conversation"}</h2><p className="mt-2 text-sm text-muted-foreground">{query ? "Try different words." : "Finish a chat. Useful records from its review are saved here."}</p></div> : <>
      {!entryId && <p className="text-xs text-muted-foreground">Records {offset + 1}–{offset + data.entries.length} of {data.total}</p>}
      <div className="space-y-4">{data.entries.map((entry) => <article key={entry.id} className="rounded-xl border border-border bg-card p-5"><h2 className="font-medium">{entry.title}</h2><KnowledgeBody entry={entry} open={Boolean(entryId)} />{entry.tags.length > 0 && <p className="mt-3 text-xs text-muted-foreground">{entry.tags.join(" · ")}</p>}<div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3"><span className="mr-auto text-xs text-muted-foreground">{date(entry.createdAt)}</span>{entry.kind === "file" ? <FileLink className="text-xs underline underline-offset-4" target={{ kind: "host", hostId: entry.source.hostId, path: entry.source.path }}>Source file</FileLink> : <><Button size="sm" variant="ghost" onClick={() => navigate.toPluginPanel("desk", { subPath: entry.taskId })}>Open task</Button><Button size="sm" variant="ghost" onClick={() => navigate.toThread(entry.threadId)}>Source conversation</Button></>}</div><p className="mt-2 break-words text-xs text-muted-foreground">{entry.kind === "file" ? `${entry.source.label} · ${entry.source.relativePath}` : entry.taskTitle}</p></article>)}</div>
      {(offset > 0 || data.nextOffset !== null) && <div className="flex justify-between"><Button variant="outline" disabled={previousOffsets.length === 0} onClick={() => { setOffset(previousOffsets.at(-1) ?? 0); setPreviousOffsets(previousOffsets.slice(0, -1)); }}>Previous page</Button><Button variant="outline" disabled={data.nextOffset === null} onClick={() => { if (data.nextOffset !== null) { setPreviousOffsets([...previousOffsets, offset]); setOffset(data.nextOffset); } }}>Next page</Button></div>}
    </>}
  </div></div>;
}
