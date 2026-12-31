import type { SyncCandidate } from "./contracts.js";
import { slackPermalink } from "./source-slack-evidence.js";
import { sourceUrl } from "./task-sources.js";

type Citation = SyncCandidate["facts"][number]["citations"][number];
export type ForwardMessage = { ref: string; key: string; citations: Citation[] };

// Ignore call IDs and quote boundaries. Message IDs in a different chat
// or channel must never mix text into the user's selection.
export function messageKey(citation: Citation) {
  const url = sourceUrl(citation.url);
  const slack = citation.source === "slack" && slackPermalink(citation.url);
  let scope: string | undefined;
  if (slack) scope = url?.hostname + "/" + slack.channel;
  if (citation.source === "clickup" && url)
    scope = /^\/t\/(?:\d+\/)?([\w-]+)\/?$/.exec(url.pathname)?.[1] ?? url.hostname + url.pathname;
  if (citation.source === "jira" && url) scope = url.hostname + url.pathname.replace(/\/$/, "");
  if (citation.source === "teams" && url) {
    const chat = url.pathname.split("/")[3];
    try { scope = decodeURIComponent(chat); } catch { scope = chat; }
  }
  return JSON.stringify([citation.source, scope, citation.messageId, new Date(citation.occurredAt).toISOString()]);
}

export function acceptedMessages(candidate: SyncCandidate): ForwardMessage[] {
  const saved = candidate.recordFactIndexes && new Set(candidate.recordFactIndexes);
  const messages = new Map<string, ForwardMessage>();
  candidate.facts.forEach((fact, i) => {
    if (saved && !saved.has(i)) return;
    for (const citation of fact.citations) {
      const key = messageKey(citation);
      let message = messages.get(key);
      if (!message) {
        message = { key, ref: `m${messages.size + 1}`, citations: [] };
        messages.set(key, message);
      }
      if (!message.citations.some(c => c.quote === citation.quote && c.url === citation.url)) message.citations.push(citation);
    }
  });
  return [...messages.values()];
}

export function excerpt(message: ForwardMessage, limit = 500) {
  const body = message.citations.map(c => c.quote).join("\n");
  return { excerpt: body.length > limit ? body.slice(0, limit) + "…" : body, truncated: body.length > limit };
}

export function quotePage(message: ForwardMessage, offset: number) {
  const quotes = message.citations.slice(offset, offset + 8).map(c => c.quote);
  return { quotes, nextOffset: offset + quotes.length < message.citations.length ? offset + quotes.length : null };
}

// Copy only the original quoted passages. The first classifier's interpretation
// can be precisely what the worker is correcting.
export function forwardedFacts(messages: ForwardMessage[]): SyncCandidate["facts"] {
  const facts: SyncCandidate["facts"] = [];
  for (const message of messages) {
    const { source, occurredAt, messageId } = message.citations[0];
    const heading = `${source} · ${occurredAt} · ${messageId}`;
    // A long document can appear in many accepted facts. Keep its quotes
    // together in one delivery while respecting each fact's storage limits.
    let group: Citation[] = [], length = 0;
    const flush = () => {
      facts.push({ kind: "progress", text: heading + "\n" + group.map(c => c.quote).join("\n"), citations: group });
      group = []; length = 0;
    };
    for (const citation of message.citations) {
      if (group.length === 8 || length + citation.quote.length > 5500) flush();
      group.push(citation);
      length += citation.quote.length + 1;
    }
    if (group.length) flush();
  }
  return facts;
}
