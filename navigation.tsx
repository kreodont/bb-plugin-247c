import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./components/ui/button.js";
import { Icon } from "./components/ui/icon.js";
import { Input } from "./components/ui/input.js";
import { deskRoute } from "./desk-routes.js";
import { cn } from "./lib/utils.js";
import { usePageSearchShortcut } from "./search-shortcut.js";
import { onPrepareSearch, recallSearch, rememberSearch, SearchResults } from "./search-ui.js";

type Guard = () => boolean | Promise<boolean>;
const NavigationGuards = createContext<((guard: Guard) => () => void) | null>(null);

export function useNavigationGuard(guard: Guard) {
  const register = useContext(NavigationGuards), latest = useRef(guard);
  latest.current = guard;
  useEffect(() => register?.(() => latest.current()), [register]);
}

const systemPages = ["system", "automatic", "backlog", "knowledge", "ux"];
function area(path: string) {
  const page = path.split("/")[0];
  return page === "day" || page === "report" ? "day" : page === "updates" ? "updates" : systemPages.includes(page) ? "system" : "tasks";
}

export type UpdateStatus = { when: string | null; detail: string; tone: "ok" | "partial" | "failed"; running: boolean };
const tones = { ok: "", partial: "text-amber-700 dark:text-amber-300", failed: "text-destructive hover:text-destructive" };

/** Tasks, Day, Updates and System are always named and one click away, with one
 * search field that reaches everything. A narrow panel moves the field to its
 * own line instead of hiding the names. Any page may hold unsaved edits, so
 * every way out of it goes through `move`. */
export function NavigationFrame({ subPath, children, returnToThread, goTo, today, reported, updates, createTask }: {
  subPath: string; children: ReactNode; returnToThread?: () => void; goTo?: (path: string) => void; today?: string; reported?: string; updates?: UpdateStatus; createTask?: () => void;
}) {
  const guards = useRef(new Set<Guard>()), flight = useRef(false), mounted = useRef(true), route = useRef({ subPath });
  if (route.current.subPath !== subPath) route.current = { subPath };
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const { path, threadId } = deskRoute(subPath), current = area(path), searchPage = path === "search";
  const [query, setQuery] = useState(() => searchPage ? recallSearch() : "");
  const register = useCallback((guard: Guard) => {
    guards.current.add(guard);
    return () => { guards.current.delete(guard); };
  }, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function move(target: "thread" | { path: string }) {
    if (flight.current || (target === "thread" ? !returnToThread : !goTo)) return;
    flight.current = true; setBusy(true); setError(null);
    const from = route.current;
    try {
      for (const guard of [...guards.current]) if (!await guard()) return;
      // Saving can finish after another navigation or after this pane closes.
      if (mounted.current && route.current === from) {
        if (target === "thread") returnToThread?.(); else goTo?.(target.path);
      }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "Could not navigate. Try again.");
    } finally {
      flight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  // Results have their own route, so Back returns to them from a task. The query
  // itself stays in this window's memory and never reaches the address.
  const [focusRequest, setFocusRequest] = useState(0);
  // Select only after the field shows the recalled words.
  useLayoutEffect(() => { if (focusRequest) { input.current?.focus(); input.current?.select(); } }, [focusRequest]);
  const showSearch = useCallback(() => { setQuery(recallSearch()); setFocusRequest(value => value + 1); }, []);
  useEffect(() => {
    if (!searchPage) { setQuery(""); return; }
    // Typing already put the caret here. Selecting would replace the next letter.
    if (document.activeElement === input.current) setQuery(recallSearch()); else showSearch();
  }, [path, searchPage, showSearch]);
  useEffect(() => onPrepareSearch(target => { if (target === root.current) showSearch(); }), [showSearch]);
  function search(value: string) {
    rememberSearch(value); setQuery(value);
    if (value.trim() && !searchPage) void move({ path: "search" });
  }
  usePageSearchShortcut(root, selected => {
    if (selected) search(selected);
    showSearch();
    if (recallSearch().trim() && !searchPage) void move({ path: "search" });
  });
  const results = () => Array.from(root.current?.querySelectorAll<HTMLElement>("[data-c247-result]") ?? []);

  return <NavigationGuards.Provider value={register}><div ref={root} className="flex h-full min-h-0 flex-col">
    <nav aria-label="247C navigation" className="@container shrink-0 border-b border-border bg-background">
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 @2xl:flex-nowrap">
        {goTo && <>
          <Button data-c247-ux-action="nav-tasks" variant={current === "tasks" ? "secondary" : "ghost"} size="sm" disabled={busy} aria-current={current === "tasks" ? "page" : undefined} onClick={() => void move({ path: "tasks" })}>Tasks</Button>
          <form role="search" className="relative order-last min-w-0 basis-full @2xl:order-none @2xl:flex-1 @2xl:basis-0" onSubmit={event => { event.preventDefault(); const list = root.current?.querySelector<HTMLElement>("[data-c247-results]"); if (list?.dataset.c247Results === query.trim()) results()[0]?.click(); }}>
            <Icon name="Search" aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input ref={input} type="search" data-c247-ux-action="search" className="h-8 max-w-2xl bg-card pl-8 text-sm" maxLength={300} value={query} aria-label="Search tasks, chats and notes" placeholder="Find a task, chat or note" onChange={event => search(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Escape") { event.preventDefault(); if (query) search(""); else event.currentTarget.blur(); }
                else if (event.key === "ArrowDown" && results().length) { event.preventDefault(); results()[0].focus(); }
              }} />
          </form>
          {createTask && <Button data-c247-ux-action="task-create" variant="ghost" size="sm" className="px-2" aria-label="New task" onClick={createTask}><Icon name="Plus" aria-hidden="true" /><span className="hidden @3xl:inline">New task</span></Button>}
          <Button data-c247-ux-action="nav-today" variant={current === "day" ? "secondary" : "ghost"} size="sm" className="px-2" disabled={busy} aria-label={`Day${reported ? `. Reported today: ${reported}` : ""}`} aria-current={current === "day" ? "page" : undefined} onClick={() => void move({ path: `day/${today}` })}><Icon name="Clock" aria-hidden="true" className="hidden @2xl:block" />Day{reported && <span className="tabular-nums text-muted-foreground">{reported}</span>}</Button>
          <Button data-c247-ux-action="nav-updates" variant={current === "updates" ? "secondary" : "ghost"} size="sm" className={cn("px-2", updates && tones[updates.tone])} disabled={busy} aria-label={`Updates${updates ? `. ${updates.detail}` : ""}`} aria-current={current === "updates" ? "page" : undefined} onClick={() => void move({ path: "updates" })}>
            {updates && updates.tone !== "ok" ? <Icon name="AlertCircle" aria-hidden="true" /> : <Icon name="RotateCcw" aria-hidden="true" className={cn(updates?.running ? "motion-safe:animate-spin" : "hidden @2xl:block")} />}<span title={updates?.detail}>Updates</span>{updates?.when && <span className={cn("tabular-nums", updates.tone === "ok" && "text-muted-foreground")}>{updates.when}</span>}</Button>
          <Button data-c247-ux-action="nav-system" variant={current === "system" ? "secondary" : "ghost"} size="sm" className="w-8 px-0" disabled={busy} aria-label="System" aria-description="Automatic work, backlog review, notes and tools" aria-current={current === "system" ? "page" : undefined} onClick={() => void move({ path: "system" })}><Icon name="Settings" aria-hidden="true" /></Button>
        </>}
        {returnToThread && <Button data-c247-ux-action="return-thread" type="button" variant="outline" size="sm" className="ml-auto" disabled={busy} aria-label="Return to thread" onClick={() => void move("thread")}><Icon name="MessageSquare" aria-hidden="true" /><span className="hidden @4xl:inline">Return to thread</span></Button>}
      </div>
      {busy && <p role="status" className="sr-only">Saving before navigation…</p>}
      {error && <p role="alert" className="px-3 pb-2 text-sm text-destructive">{error}</p>}
    </nav>
    <div className="min-h-0 flex-1" onKeyDown={event => {
      const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0, list = step ? results() : [], index = list.indexOf(event.target as HTMLElement);
      if (index < 0) return;
      event.preventDefault();
      if (index + step < 0) input.current?.focus(); else list[index + step]?.focus();
    }}>{searchPage && query.trim() ? <SearchResults query={query.trim()} threadId={threadId} /> : children}</div>
  </div></NavigationGuards.Provider>;
}
