import { useEffect, useId, useState } from "react";
import { useRpc, type PluginPendingInteractionProps } from "@get-bb/plugin-sdk/app";
import type { z } from "zod";
import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import type { rpcContract } from "./contracts.js";
import { forwardForm, type forwardTargets } from "./source-forward-contracts.js";
import { sourceUrl } from "./task-sources.js";

type Page = z.infer<typeof forwardTargets.output>;
type Preview = z.infer<typeof forwardForm>["messages"][number];
const reasons = {
  "automatic-off": "Automatic work is off.",
  uncertain: "The destination is unclear.",
  check: "The worker asked you to check the destination.",
  cancelled: "You previously cancelled forwarding one or more of these messages.",
};

function SourceQuote({ item, updateId }: { item: Preview; updateId: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const [more, setMore] = useState<{ quotes: string[]; nextOffset: number | null }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const link = sourceUrl(item.url);
  const source = item.source === "clickup" ? "ClickUp" : item.source.slice(0, 1).toUpperCase() + item.source.slice(1);
  const label = source + " · " + new Date(item.occurredAt).toLocaleString();
  async function load() {
    setLoading(true); setError(false);
    try {
      const next = await rpc.call("forwardQuotes", { updateId, ref: item.ref, offset: more?.nextOffset ?? 0 });
      setMore({ ...next, quotes: [...(more?.quotes ?? []), ...next.quotes] });
    } catch { setError(true); }
    finally { setLoading(false); }
  }
  return <div className="space-y-1">
    {link?.protocol === "https:" ? <a href={link.href} target="_blank" rel="noopener noreferrer" className="underline">{label}</a> : <span>{label}</span>}
    {(more?.quotes ?? [item.excerpt]).map((quote, i) =>
      <blockquote key={i} className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{quote}</blockquote>)}
    {item.truncated && more?.nextOffset !== null &&
      <button type="button" className="underline" disabled={loading} onClick={() => void load()}>
        {loading ? "Loading…" : more ? "Show more quotes" : "Read full quotes"}
      </button>}
    {error && <p role="alert">Could not load the quotes. Try again or open the source.</p>}
  </div>;
}

export function ForwardSourceForm({ interaction, submit, cancel }: PluginPendingInteractionProps) {
  const rpc = useRpc<typeof rpcContract>();
  const group = useId();
  const data = forwardForm.parse(interaction.payload);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<Page>();
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    setError(""); setSelected(undefined);
    if (!offset) setPage(undefined);
    const timer = setTimeout(() => {
      rpc.call("forwardTargets", { origin: data.origin, suggestedId: data.suggestedId, query, offset })
        .then(next => {
          if (current) setPage(prev => offset && prev ? { ...next, items: [...prev.items, ...next.items] } : next);
        }).catch(() => { if (current) setError("Could not load tasks. Try changing the search."); });
    }, query ? 150 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [rpc, data.origin, data.suggestedId, query, offset]);

  const choice = page?.items.find(t => t.id === selected);
  async function resolve(forward: boolean) {
    if (busy || (forward && !choice)) return;
    setBusy(true); setError("");
    try {
      if (forward && choice) await submit({ id: choice.id, revision: choice.revision });
      else await cancel();
    } catch { setBusy(false); setError("Your choice could not be submitted. Try again."); }
  }

  return <section className="flex min-w-0 flex-col gap-3 p-3 text-sm text-foreground" aria-label="Forward source messages">
    <p>{reasons[data.reason]}{" "}
      Choose a task to receive the quotes and notify its work chat. The original task keeps its history.</p>
    <div className="max-h-36 space-y-2 overflow-auto rounded-md border border-border p-2 text-xs">
      {data.messages.map(item => <SourceQuote key={item.ref} item={item} updateId={data.updateId} />)}
    </div>
    <Input aria-label="Find a destination task" placeholder="Search by title or ticket" maxLength={200} disabled={busy}
      value={query} onChange={event => { setSelected(undefined); setPage(undefined); setOffset(0); setQuery(event.target.value); }} />
    <fieldset disabled={busy} className="max-h-52 min-w-0 overflow-auto">
      <legend className="sr-only">Destination task</legend>
      {!page && !error && <p role="status">Loading tasks…</p>}
      {page?.items.length === 0 && <p>No matching open or waiting tasks.</p>}
      {page?.items.map(task => <label key={task.id} className="flex cursor-pointer items-start gap-2 rounded-md p-2 hover:bg-state-hover">
        <input type="radio" name={group} className="mt-1" checked={selected === task.id} onChange={() => setSelected(task.id)} />
        <span className="min-w-0 break-words [overflow-wrap:anywhere]">{task.title}
          <span className="block text-xs text-muted-foreground">{task.status === "waiting" ? "Waiting for response" : "Open"}
            {task.detail ? " · " + task.detail : ""}{task.id === data.suggestedId ? " · Suggested" : ""}</span>
        </span>
      </label>)}
      {page?.nextOffset != null && <Button variant="ghost" size="sm" type="button" disabled={page.nextOffset === offset}
        onClick={() => setOffset(page.nextOffset!)}>Show more tasks</Button>}
    </fieldset>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void resolve(false)}>Cancel</Button>
      <Button type="button" size="sm" disabled={busy || !choice} onClick={() => void resolve(true)}>
        Forward {data.messages.length === 1 ? "message" : `${data.messages.length} messages`}
      </Button>
    </div>
  </section>;
}
