import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useBbNavigate, useSdk } from "@get-bb/plugin-sdk/app";
import { Icon } from "./components/ui/icon.js";
import { highlightThread, readThreadMessages, threadMatches, type FindMessage } from "./thread-find.js";

export type FindRequest = {
  threadId: string;
  surface: HTMLElement | null;
  embedded: boolean;
  from: HTMLElement | null;
  seed?: string;
  searchAll: (query?: string) => void;
};

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const control = "rounded p-1.5 hover:bg-muted focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-35";

export function ThreadFind({ request, dismiss }: { request: FindRequest; dismiss: () => void }) {
  const { threadId, surface, embedded } = request;
  const sdk = useSdk(), navigate = useBbNavigate();
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(request.seed ?? "");
  const [messages, setMessages] = useState<FindMessage[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [active, setActive] = useState<string>();
  const [limit, setLimit] = useState(20);
  const searching = Boolean(query.trim());
  const matches = useMemo(() => threadMatches(messages, query), [messages, query]);
  const index = matches.findIndex(hit => hit.message.id === active);
  const count = matches.length;

  useEffect(() => highlightThread(surface, query), [surface, query]);
  useLayoutEffect(() => {
    setActive(undefined);
    if (request.seed !== undefined) setQuery(request.seed);
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [request]);
  useLayoutEffect(() => {
    const position = () => {
      if (!box.current) return;
      const rect = surface?.getBoundingClientRect();
      if (!rect?.width) return;
      const style = box.current.style;
      style.right = Math.max(8, window.innerWidth - rect.right + 12) + "px";
      style.top = Math.min(Math.max(8, rect.top + 10), window.innerHeight * 0.45) + "px";
      style.width = Math.min(410, Math.max(270, rect.width - 24)) + "px";
    };
    position();
    const observer = surface && typeof ResizeObserver !== "undefined" ? new ResizeObserver(position) : null;
    if (surface) observer?.observe(surface);
    window.addEventListener("resize", position);
    return () => { observer?.disconnect(); window.removeEventListener("resize", position); };
  }, [surface]);
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (box.current && !e.composedPath().includes(box.current)) dismiss(); };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [dismiss]);
  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const { signal } = controller;
    setStatus("loading");
    void readThreadMessages(threadId, args => sdk.threads.timeline(args), signal, setMessages)
      .then(() => { if (!signal.aborted) setStatus("ready"); },
        () => { if (!signal.aborted) setStatus("failed"); });
    return () => controller.abort();
  }, [sdk, threadId, searching, attempt]);

  function close() {
    dismiss();
    if (request.from?.isConnected) request.from.focus({ preventScroll: true });
  }
  function reveal(message: FindMessage) {
    // BB loads older rows and reveals the message in its owning pane.
    const options = { messageSeq: message.sequence, split: false };
    navigate.toThread(threadId, options);
    if (embedded) { dismiss(); return; }
    setActive(message.id);
    input.current?.focus({ preventScroll: true });
  }
  function move(delta: number) {
    if (!count) return;
    const next = index < 0 ? (delta > 0 ? 0 : count - 1) : (index + delta + count) % count;
    reveal(matches[next].message);
  }

  return <div ref={box} data-c247-thread-find="" role="search" aria-label="Find in thread"
    className="fixed right-3 top-14 z-50 w-[410px] max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg"
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
      else if (event.target === input.current && ["ArrowUp", "ArrowDown", "Enter"].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        move(event.key === "ArrowUp" || (event.key === "Enter" && event.shiftKey) ? -1 : 1);
      }
    }}>
    <style>{"::highlight(c247-thread-match) { background-color: #ffdf79; color: #24292f }"}</style>
    <div className="flex items-center gap-0.5 p-1.5">
      <label className="mr-1 flex min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-background px-2 focus-within:ring-1 focus-within:ring-ring">
        <Icon name="Search" className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input ref={input} role="searchbox" aria-label="Find in thread" placeholder="Find in thread…"
          className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none" autoComplete="off" autoCorrect="off"
          spellCheck={false} autoCapitalize="off" maxLength={300} value={query} onClick={() => setActive(undefined)}
          onChange={event => {
            setQuery(event.target.value); setActive(undefined); setLimit(20);
            if (!event.target.value.trim()) setMessages([]);
          }} />
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground" role="status" aria-atomic="true">
          {searching && (index >= 0 ? (index + 1) + " / " + count : count > 0 ? count + (count === 1 ? " message" : " messages") : status === "ready" ? "No matches" : "")}
        </span>
      </label>
      <button type="button" aria-label="Previous message" title="Previous message (Shift+Enter)" className={control} disabled={!count} onClick={() => move(-1)}>
        <Icon name="ChevronDown" className="size-4 rotate-180" />
      </button>
      <button type="button" aria-label="Next message" title="Next message (Enter)" className={control} disabled={!count} onClick={() => move(1)}>
        <Icon name="ChevronDown" className="size-4" />
      </button>
      <button type="button" aria-label="Close search" title="Close search (Esc)" className={control} onClick={close}>
        <Icon name="X" className="size-4" />
      </button>
    </div>
    {searching && status === "failed" && <div role="alert" className="flex justify-between gap-2 px-3 py-2 text-xs">
      Could not load the entire thread.
      <button type="button" className="underline" onClick={() => setAttempt(n => n + 1)}>Retry</button>
    </div>}
    {index < 0 && count > 0 && <div className="max-h-[35vh] overflow-y-auto border-t border-border p-1">
      {matches.slice(0, limit).map(({ message, before, match, after }) =>
        <button type="button" key={message.id} onClick={() => reveal(message)}
          className="block w-full rounded-md px-2 py-2 text-left hover:bg-muted focus-visible:bg-muted">
          <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{message.role === "user" ? "You" : "Assistant"}</span><span>{date.format(message.createdAt)}</span>
          </span>
          <span className="mt-1 line-clamp-2 break-words text-sm">{before}<mark className="rounded-sm bg-yellow-400/40 text-foreground">{match}</mark>{after}</span>
        </button>)}
      {count > limit && <button type="button" className="w-full p-2 text-xs underline" onClick={() => setLimit(n => n + 20)}>Show more messages</button>}
    </div>}
    {index < 0 && <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground">
      <span>{searching && status === "loading" ? "Searching…" : count ? "Enter to jump" : "This thread"}</span>
      <button type="button" className="hover:text-foreground" onClick={() => { dismiss(); request.searchAll(query || undefined); }}>
        Search all 247C <kbd className="ml-1 font-sans">{/Mac|iPhone|iPad/.test(navigator.platform) ? "⇧⌘F" : "Ctrl+Shift+F"}</kbd>
      </button>
    </div>}
  </div>;
}
