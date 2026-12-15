import { useEffect, useState } from "react";
import { useRpc, useSettings } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { editorRpcContract } from "./contracts.js";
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

export function PatchWindowLinks() {
  const rpc = useRpc<typeof editorRpcContract>();
  const { values, isLoading } = useSettings();
  const enabled = !isLoading && values?.patchLinksInWindow !== false;
  useEffect(() => {
    if (!enabled || !localMac(navigator.platform, location.hostname)) return;
    return interceptPatchLinks(async link => {
      let indicator: string | number | undefined;
      const timer = setTimeout(() => { indicator = toast.loading("Opening comparison…"); }, 450);
      try { return await rpc.call("editorOpenReview", link); }
      finally {
        clearTimeout(timer);
        if (indicator !== undefined) toast.dismiss(indicator);
      }
    });
  }, [enabled, rpc]);
  return null;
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
