import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useBbContext, useBbNavigate, useRealtime, useRpc, useSettings, useSidebarSplitLayout } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/ui/dialog.js";
import type { editorRpcContract, PatchReport } from "./contracts.js";
import type { PatchTarget } from "./lib/patch-references.js";
import { observePatchMentions } from "./patch-mentions.js";
import { localMac, storagePatch, windowLink, type WindowLink } from "./lib/window-link.js";
import { controlStyle } from "./components/DiffControls.js";

type Open = (link: WindowLink) => Promise<{ opened: boolean }>;

export function interceptPatchLinks(open: Open) {
  let active = true;
  let latest = 0;
  const click = (event: MouseEvent) => {
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const anchor = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement);
    if (!anchor || anchor.hasAttribute("download")) return;
    const href = anchor.getAttribute("href");
    const link = href && windowLink(href);
    if (!link) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const requested = ++latest;
    // Replay the original anchor only if this request is still current.
    // click() is untrusted, so it reaches BB's own handler exactly once.
    const fallback = () => {
      if (active && latest === requested && anchor.isConnected && anchor.getAttribute("href") === href) anchor.click();
    };
    void open(link).then(result => { if (!result.opened) fallback(); }, fallback);
  };
  window.addEventListener("click", click, true);
  return () => { active = false; window.removeEventListener("click", click, true); };
}

function useReviewWindow() {
  const rpc = useRpc<typeof editorRpcContract>();
  const { values, isLoading } = useSettings();
  const enabled = !isLoading && values?.patchLinksInWindow !== false && localMac(navigator.platform, location.hostname);
  const open = useCallback(async (link: WindowLink) => {
    let indicator: string | number | undefined;
    const timer = setTimeout(() => { indicator = toast.loading("Opening comparison…"); }, 450);
    try { return await rpc.call("editorOpenReview", link); }
    finally {
      clearTimeout(timer);
      if (indicator !== undefined) toast.dismiss(indicator);
    }
  }, [rpc]);
  return enabled ? open : null;
}

export function PatchWindowLinks() {
  const { threadId } = useBbContext();
  const layout = useSidebarSplitLayout();
  const open = useReviewWindow();
  useEffect(() => open ? interceptPatchLinks(open) : undefined, [open]);
  if (layout) return <>{layout.panes.map(pane => pane.threadId && (
    <WorkerLinks key={pane.paneId + pane.threadId} threadId={pane.threadId} paneId={pane.paneId} />
  ))}</>;
  return threadId ? <WorkerLinks key={threadId} threadId={threadId} paneId={null} /> : null;
}

export function PatchChat({ threadId, children }: { threadId: string; children: ReactNode }) {
  const container = useRef<HTMLDivElement>(null);
  return <div ref={container} data-c247-patch-chat="" data-c247-thread-id={threadId} tabIndex={-1} className="h-[min(70vh,760px)] min-h-96">
    {children}
    <WorkerLinks key={threadId} threadId={threadId} paneId={null} container={container} />
  </div>;
}

function WorkerLinks({ threadId, paneId, container }: {
  threadId: string; paneId: string | null; container?: RefObject<HTMLDivElement | null>;
}) {
  const rpc = useRpc<typeof editorRpcContract>();
  const navigate = useBbNavigate();
  const open = useReviewWindow();
  const [reports, setReports] = useState<PatchReport[]>([]);
  const [choice, setChoice] = useState<{ matches: PatchTarget[]; trigger: HTMLElement }>();
  const [revision, refresh] = useState(0);
  useRealtime("worker-patches-changed", event => {
    if ((event as { threadId?: string } | null)?.threadId === threadId) refresh(n => n + 1);
  });
  useEffect(() => {
    let active = true;
    void rpc.call("editorWorkerPatches", { threadId }).then(result => {
      if (active) setReports(result);
    }, () => { if (active) setReports([]); });
    return () => { active = false; };
  }, [rpc, threadId, revision]);
  const preview = useCallback((target: PatchTarget) => {
    const opened = navigate.experimental_openFilePreview({
      target: { kind: "thread-storage", threadId, path: target.relativePath },
      location: { kind: "line", line: target.line, column: null },
    });
    if (!opened) toast.error("Could not open this comparison.");
  }, [navigate, threadId]);
  useEffect(() => {
    const root = container ? container.current : document.body;
    if (!root || !reports.length) return;
    return observePatchMentions(root, paneId, reports, (matches, trigger) => {
      // Single links already go through the same window capture as Markdown.
      if (matches.length === 1) preview(matches[0]);
      else setChoice({ matches, trigger });
    });
  }, [container, paneId, reports, preview]);
  if (!choice) return null;
  const choose = async (target: PatchTarget) => {
    setChoice(undefined);
    const { path, line } = target;
    if (open && (await open({ threadId, path, line }).catch(() => null))?.opened) return;
    preview(target);
  };
  return <Dialog open onOpenChange={value => { if (!value) setChoice(undefined); }}>
    <DialogContent onCloseAutoFocus={event => { event.preventDefault(); choice.trigger.focus(); }}>
      <DialogHeader>
        <DialogTitle>Choose a diff</DialogTitle>
        <DialogDescription>More than one change matches this file in the conversation.</DialogDescription>
      </DialogHeader>
      <div className="max-h-[55vh] space-y-1 overflow-y-auto">
        {choice.matches.map(target => (
          <button key={target.path + ":" + target.line} type="button" onClick={() => void choose(target)}
            className="block w-full cursor-pointer rounded-md p-2 text-left text-sm hover:bg-muted focus-visible:ring-1 focus-visible:ring-ring">
            <span className="block break-all font-medium">{target.relativePath}</span>
            <span className="block break-all font-mono text-xs text-muted-foreground">{target.file} · line {target.line}</span>
          </button>
        ))}
      </div>
    </DialogContent>
  </Dialog>;
}

export function OpenPatchWindow({ path, line, saved }: { path: string; line: number; saved: boolean }) {
  const rpc = useRpc<typeof editorRpcContract>();
  const [busy, setBusy] = useState(false);
  const target = storagePatch(path, line);
  if (!target || !localMac(navigator.platform, location.hostname)) return null;
  const open = async () => {
    setBusy(true);
    try {
      const { opened } = await rpc.call("editorOpenReview", target);
      if (!opened) toast.error("Could not open a window. Check the saved patch and local Mac developer tools.");
    } catch { toast.error("Could not open the comparison window."); }
    finally { setBusy(false); }
  };
  return (
    <button type="button" className={controlStyle} aria-label="Open in separate window"
      title={saved ? "Open in separate window" : "Save the patch to open it in a separate window"}
      disabled={!saved || busy} onClick={() => void open()}>
      {busy ? "Opening…" : (
        <svg viewBox="0 0 16 16" className="size-3.5" fill="none" aria-hidden>
          <path d="M7 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V9M9 2h5v5M7 9l7-7"
            stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}
