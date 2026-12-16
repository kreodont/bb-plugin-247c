import type { useSdk } from "@get-bb/plugin-sdk/app";

type Timeline = ReturnType<typeof useSdk>["threads"]["timeline"];
type Row = Awaited<ReturnType<Timeline>>["rows"][number];

export type FindMessage = {
  id: string;
  role: "user" | "assistant";
  sequence: number;
  createdAt: number;
  text: string;
};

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
    const text = row.text.replace(/\s+/gu, " ").trim();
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

// BB renders only a moving window of the conversation. Decorate mounted text
// without changing its nodes, message selection or link behavior.
export function highlightThread(surface: HTMLElement | null, query: string) {
  const search = literal(query);
  if (!surface || !search || typeof Highlight === "undefined" || !CSS.highlights) return;
  const pattern = new RegExp(search, "giu");
  const name = "c247-thread-match";
  let frame: number | undefined;
  const draw = () => {
    frame = undefined;
    const marks = new Highlight();
    messages: for (const body of Array.from(surface.querySelectorAll("[data-message-column] [data-markdown-preview]"))) {
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement?.closest('button, [aria-hidden="true"]')) continue;
        for (const match of (node.nodeValue ?? "").matchAll(pattern)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          marks.add(range);
          if (marks.size >= 1000) break messages;
        }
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
