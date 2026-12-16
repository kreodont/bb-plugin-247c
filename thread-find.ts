import type { useSdk } from "@get-bb/plugin-sdk/app";
import { lexer, type MarkedToken, type Token } from "marked";

type Timeline = ReturnType<typeof useSdk>["threads"]["timeline"];
type Row = Awaited<ReturnType<Timeline>>["rows"][number];

export type FindMessage = {
  id: string;
  role: "user" | "assistant";
  sequence: number;
  createdAt: number;
  text: string;
};

// Parse only text. Never render HTML, execute directives or fetch a linked
// resource while reading a thread. Code blocks keep their literal contents.
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
function tokenText(tokens: Token[], separator = ""): string {
  return tokens.map(item => {
    const token = item as MarkedToken;
    switch (token.type) {
      case "space": case "hr": case "br": case "def": return " ";
      case "table": return [token.header, ...token.rows].flatMap(row => row.map(cell => tokenText(cell.tokens))).join(" ");
      case "list": return tokenText(token.items, " ");
      case "list_item": case "blockquote": return tokenText(token.tokens, " ");
      case "code": return token.text;
      case "html": return token.raw;
    }
    if ("tokens" in token && token.tokens) return tokenText(token.tokens);
    // The lexer escapes inline text and code spans once.
    return token.text.replace(/&(amp|lt|gt|quot|#39);/g, (_, key) => entities[key]);
  }).join(separator);
}

export function messageText(source: string) {
  let text = source;
  try { text = tokenText(lexer(source), " "); }
  catch { /* An incomplete Markdown turn can still be searched as text. */ }
  return text.replace(/\s+/gu, " ").trim();
}

// Read the active conversation on demand. The global task index may not
// include the latest turn, or even know about a manually opened chat.
export async function readThreadMessages(
  threadId: string, timeline: Timeline, signal: AbortSignal, update: (messages: FindMessage[]) => void,
) {
  const messages = new Map<string, FindMessage>();
  const cursors = new Set<string>();
  let cursor: { anchorId: string; anchorSeq: number } | null = null;
  function collect(row: Row) {
    if (row.threadId !== threadId) return;
    if (row.kind === "turn") {
      if (!row.children && row.summaryCount > 0) throw new Error("Missing conversation rows");
      row.children?.forEach(collect);
      return;
    }
    if (row.kind !== "conversation" || messages.has(row.id)) return;
    if (row.role === "user" && (row.turnRequest.status !== "accepted" || row.initiator !== "user")) return;
    const text = messageText(row.text);
    if (text) messages.set(row.id, {
      id: row.id, role: row.role, sequence: row.messageSeq, createdAt: row.createdAt, text,
    });
  }
  while (!signal.aborted) {
    const page = await timeline({
      threadId, segmentLimit: "100", includeNestedRows: "true", summaryOnly: "false", deferContent: "false", signal,
      ...(cursor && { beforeAnchorId: cursor.anchorId, beforeAnchorSeq: String(cursor.anchorSeq) }),
    });
    if (signal.aborted) return;
    page.rows.forEach(collect);
    update([...messages.values()].sort((a, b) => b.sequence - a.sequence));
    if (!page.timelinePage.hasOlderRows) return;
    cursor = page.timelinePage.olderCursor;
    const key = JSON.stringify(cursor);
    if (!cursor || cursors.has(key)) throw new Error("Invalid conversation cursor");
    cursors.add(key);
  }
}

function literal(query: string) {
  const text = query.trim().replace(/\s+/gu, " ");
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// One result per message. Treat punctuation (including code and paths) literally.
export function threadMatches(messages: FindMessage[], query: string) {
  const search = literal(query);
  if (!search) return [];
  const pattern = new RegExp(search, "iu");
  return messages.flatMap(message => {
    const match = pattern.exec(message.text);
    if (!match) return [];
    const start = match.index, end = start + match[0].length;
    return [{
      message,
      before: (start > 52 ? "…" : "") + message.text.slice(Math.max(0, start - 52), start),
      match: match[0],
      after: message.text.slice(end, end + 100) + (message.text.length > end + 100 ? "…" : ""),
    }];
  });
}

// A selection can include plain text, a filename link and inline formatting.
// Keep offsets into the existing text nodes so a single range can span them.
function* renderedMatches(body: Element, pattern: RegExp) {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const parts: { node: Node; offset: number }[] = [];
  let text = "", previous: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!node.nodeValue || !parent || parent.closest('button, [aria-hidden="true"]')) continue;
    const block = parent.closest("p, h1, h2, h3, h4, h5, h6, li, pre, th, td");
    if (text && previous !== block) text += " ";
    previous = block;
    parts.push({ node, offset: text.length });
    text += node.nodeValue;
  }
  let index = 0;
  function partAt(offset: number) {
    while (index + 1 < parts.length && parts[index + 1].offset <= offset) index++;
    return parts[index];
  }
  for (const match of text.matchAll(pattern)) {
    const start = match.index, end = start + match[0].length;
    const first = partAt(start), last = partAt(end - 1);
    const range = document.createRange();
    range.setStart(first.node, start - first.offset);
    range.setEnd(last.node, end - last.offset);
    yield range;
  }
}

// BB renders only a moving window of the conversation. Decorate mounted text
// without changing its nodes, message selection or link behavior.
export function highlightThread(surface: HTMLElement | null, query: string) {
  const search = literal(query);
  if (!surface || !search || typeof Highlight === "undefined" || !CSS.highlights) return;
  const pattern = new RegExp(search.replaceAll(" ", "\\s+"), "giu");
  const name = "c247-thread-match";
  let frame: number | undefined;
  const draw = () => {
    frame = undefined;
    const marks = new Highlight();
    messages: for (const body of Array.from(surface.querySelectorAll("[data-message-column] [data-markdown-preview]"))) {
      for (const range of renderedMatches(body, pattern)) {
        marks.add(range);
        if (marks.size >= 1000) break messages;
      }
    }
    CSS.highlights.set(name, marks);
  };
  const schedule = () => { frame ??= requestAnimationFrame(draw); };
  const observer = new MutationObserver(schedule);
  observer.observe(surface, { childList: true, subtree: true, characterData: true });
  schedule();
  return () => {
    observer.disconnect();
    if (frame !== undefined) cancelAnimationFrame(frame);
    CSS.highlights.delete(name);
  };
}
