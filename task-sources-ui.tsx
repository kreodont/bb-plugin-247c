import { useState } from "react";
import { useSettings } from "@get-bb/plugin-sdk/app";
import type { TaskSourceLink } from "./contracts.js";
import { Button } from "./components/ui/button.js";
import { Icon } from "./components/ui/icon.js";
import { sourceHref, sourceUrl } from "./task-sources.js";

const sourceDate = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));

const time = (link: TaskSourceLink) => link.occurredAt && Number.isFinite(Date.parse(link.occurredAt)) ? Date.parse(link.occurredAt) : 0;

/** Links to where the task came from: the primary one, then the latest. */
export function TaskSources({ links, primaryUrl, onPrimary, busy = false }: { links: TaskSourceLink[]; primaryUrl?: string; onPrimary?: (url: string) => void; busy?: boolean }) {
  const { values } = useSettings();
  const [expanded, setExpanded] = useState(false);
  const safe = links.filter(link => sourceUrl(link.url)).sort((a, b) => Number(b.url === primaryUrl) - Number(a.url === primaryUrl) || time(b) - time(a));
  if (!safe.length) return null;
  const shown = expanded ? safe : safe.slice(0, 3);
  return <nav aria-label="Task sources" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
    {shown.map(link => <span key={link.url} className="inline-flex max-w-full items-center gap-1"><a href={sourceHref(link.url, values?.slackLinksInBrowser === true)} target="_blank" rel="noopener noreferrer"
      title={`${link.url === primaryUrl ? "Primary source · " : ""}${link.origin ? "Original task source" : "Source of an accepted record or change"}\n${link.url}`}
      className="inline-flex max-w-full items-center gap-1.5 rounded py-1 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Icon name="ExternalLink" aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{link.label}</span>
      {link.url === primaryUrl && safe.length > 1 && <span className="text-xs text-muted-foreground">Primary</span>}
      {time(link) > 0 && <time dateTime={link.occurredAt!} className="shrink-0 text-xs text-muted-foreground">{sourceDate(link.occurredAt!)}</time>}
    </a>{expanded && onPrimary && link.url !== primaryUrl && <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-muted-foreground" disabled={busy}
      aria-label={`Make primary source: ${link.label} (${link.url})`} onClick={() => onPrimary(link.url)}>Make primary</Button>}</span>)}
    {safe.length > 1 && <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-muted-foreground" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "Show less" : safe.length > 3 ? `All ${safe.length} sources` : "Manage"}</Button>}
  </nav>;
}
