import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useBbContext, useBbNavigate, useSettings, useSidebarSplitLayout, experimental_useSidebarThreads } from "@get-bb/plugin-sdk/app";
import { prepareSearch } from "./search-ui.js";
import { withThread } from "./desk-routes.js";
import { ThreadFind, type FindRequest } from "./thread-find-ui.js";

type PageSearch = { root: HTMLElement; open: (query?: string) => void };
const pages = new Set<PageSearch>();

// The page owns navigation so its unsaved-edit guards also apply to shortcuts.
export function usePageSearchShortcut(root: RefObject<HTMLElement | null>, open: PageSearch["open"]) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!root.current) return;
    const page = { root: root.current, open: (query?: string) => latest.current(query) };
    pages.add(page);
    return () => { pages.delete(page); };
  }, [root]);
}

// BB owns the route and split layout. Embedded task chats carry their own
// thread ID because they share the page's pane and route.
function paneId(element: Element | null): string | undefined {
  return element?.closest<HTMLElement>("[data-split-pane-id]")?.dataset.splitPaneId
    ?? element?.closest<HTMLElement>('[data-panel-id^="plugin-panel-main-"]')?.dataset.panelId?.slice("plugin-panel-main-".length);
}
const excluded = '[data-app-terminal], [data-app-browser], .monaco-editor, [data-c247-search-ignore]';
const modal = '[aria-modal="true"]:not([inert]):not([inert] *):not([data-state="closed"]), [role="dialog"][data-state="open"]:not([inert]):not([inert] *)';

export function searchAction(event: KeyboardEvent, platform = navigator.platform) {
  const mac = /Mac|iPhone|iPad/.test(platform);
  if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey) return;
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
  if (event.code === "KeyF" || event.key.toLowerCase() === "f") return event.shiftKey ? "all" : "find";
}

export function selectedSearchText(target: Element, root?: HTMLElement): string | undefined {
  let text = "";
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    if (target instanceof HTMLInputElement && target.type === "password") return;
    text = target.value.slice(target.selectionStart ?? 0, target.selectionEnd ?? 0);
  } else {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && (!root || (root.contains(selection.anchorNode) && root.contains(selection.focusNode)))) text = selection.toString();
  }
  return text.trim().replace(/\s+/g, " ").slice(0, 300) || undefined;
}

export function SearchShortcut() {
  const context = useBbContext(), navigate = useBbNavigate(), { values } = useSettings();
  const { threads } = experimental_useSidebarThreads(), layout = useSidebarSplitLayout();
  const [find, setFind] = useState<FindRequest>();
  const dismiss = useCallback(() => setFind(undefined), []);
  useEffect(() => {
    if (!find) return;
    if (find.embedded) {
      const check = () => {
        if (!find.surface?.isConnected || find.surface.dataset.c247ThreadId !== find.threadId) dismiss();
      };
      const observer = new MutationObserver(check);
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-c247-thread-id"] });
      return () => observer.disconnect();
    }
    const active = layout ? layout.panes.find(pane => pane.isFocused)?.threadId : context.threadId;
    if (active !== find.threadId) dismiss();
  }, [find, layout, context.threadId, dismiss]);
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const action = searchAction(event);
      if (!action) return;
      const target = event.target instanceof Element ? event.target : document.body;
      if (target.closest(excluded) || document.querySelector(modal)) return;
      const bar = target.closest("[data-c247-thread-find]");
      if (find && bar) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (action === "all") { dismiss(); find.searchAll(bar.querySelector("input")?.value || undefined); }
        else setFind({ ...find, seed: undefined });
        return;
      }
      const focused = layout?.panes.find(pane => pane.isFocused);
      const owner = paneId(target) ?? focused?.paneId;
      const page = [...pages].find(page => page.root.contains(target)
        || (owner ? paneId(page.root) === owner : !context.threadId && pages.size === 1));
      const selection = window.getSelection();
      const origin = target === document.body ? selection?.anchorNode?.parentElement ?? target : target;
      const embedded = page?.root.contains(origin) ? origin.closest<HTMLElement>("[data-c247-thread-id]") : null;
      if (page && !embedded) {
        if (action === "all") return;
        event.preventDefault(); event.stopImmediatePropagation();
        dismiss();
        page.open(selectedSearchText(target, page.root));
        return;
      }
      const pane = layout?.panes.find(pane => pane.paneId === owner);
      // A panel or another plugin in a split must not inherit the route's chat.
      const threadId = embedded?.dataset.c247ThreadId ?? (pane ? pane.threadId : context.threadId);
      if (!threadId || (!embedded && owner && layout && !pane)) return;
      const thread = threads.find(thread => thread.id === threadId);
      const projectId = thread?.projectId ?? (context.threadId === threadId ? context.projectId : null);
      const projectMatches = Boolean(values?.threadProjectId && projectId === values.threadProjectId);
      if (!embedded && thread?.originPluginId !== "247c" && !projectMatches) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const surface = embedded ?? target.closest<HTMLElement>("[data-thread-window]")
        ?? Array.from(document.querySelectorAll<HTMLElement>("[data-thread-window]")).find(
          el => !el.closest("[data-c247-thread-id]") && (!owner || paneId(el) === owner)) ?? null;
      const searchAll = page?.open ?? ((query?: string) => {
        prepareSearch(query);
        navigate.toPluginPanel("desk", { subPath: withThread("search", threadId) });
      });
      const seed = selectedSearchText(target, surface ?? undefined);
      if (action === "all") { dismiss(); searchAll(seed); return; }
      setFind({ threadId, surface, embedded: Boolean(embedded), seed, searchAll,
        from: document.activeElement instanceof HTMLElement ? document.activeElement : null });
    };
    // Let BB handle its own shortcuts outside the 247C page or chat.
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [context, navigate, values?.threadProjectId, threads, layout, find, dismiss]);
  return find ? <ThreadFind key={find.threadId} request={find} dismiss={dismiss} /> : null;
}
