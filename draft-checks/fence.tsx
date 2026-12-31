import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import {
  experimental_copyToClipboard, useRealtime, useRealtimeConnectionState, useRpc, useSettings,
  type PluginAppBuilder, type PluginMessageDirectiveMessage,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Icon } from "../components/ui/icon.js";
import type { rpcContract } from "../contracts.js";
import { comparableText, type DraftResult } from "./contracts.js";

// BB added this experimental slot after the minimum SDK supported by 247C.
// Leave native code blocks intact on hosts that do not offer it.
export type FenceProps = {
  code: string; language: string; status: "streaming" | "closed" | "unclosed"; index: number;
  message: PluginMessageDirectiveMessage; Original: ComponentType;
};
type FenceSlot = {
  experimental_codeFenceRenderer?: (registration: { id: string; languages: string[]; component: ComponentType<FenceProps> }) => void;
};
export function registerDraftChecks(app: PluginAppBuilder) {
  (app.slots as FenceSlot).experimental_codeFenceRenderer?.({ id: "reply-drafts", languages: ["text"], component: DraftFence });
}

async function matches(text: string, digest: string) {
  const bytes = new TextEncoder().encode(comparableText(text));
  const result = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, "0")).join("") === digest;
}

export function DraftFence(props: FenceProps) {
  const { values } = useSettings();
  const { message, code, index, language, status, Original } = props;
  if (!values?.draftChecks || !message.turnId || status !== "closed" || language !== "text" || !code.trim()) return <Original />;
  return <CheckedFence key={JSON.stringify([message.threadId, message.turnId, message.id, index])} {...props} />;
}

function CheckedFence({ message, index, code, Original }: FenceProps) {
  const rpc = useRpc<typeof rpcContract>(), connection = useRealtimeConnectionState();
  const { threadId, turnId, id: messageId } = message;
  const [snapshot, setSnapshot] = useState<{ code: string; result: DraftResult | "unknown" } | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback((payload: unknown) => {
    if ((payload as { threadId?: string } | null)?.threadId === threadId) setVersion(v => v + 1);
  }, [threadId]);
  useRealtime("draft-check-changed", refresh);
  useEffect(() => {
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      // Only identifiers enter the lookup. No clipboard access, draft text
      // upload or model launch happens in the renderer.
      try {
        const result = await rpc.call("draftCheck", { threadId, turnId: turnId!, messageId, index });
        if (!live) return;
        if (!result) { setSnapshot(null); return; }
        const same = await matches(code, result.digest).catch(() => false);
        if (!live) return;
        setSnapshot({ code, result: same ? result : "unknown" });
        if (result.status === "checking") retry = setTimeout(read, 4000);
      } catch {
        if (live) setSnapshot(prev => prev ? { code, result: "unknown" } : null);
      }
    }
    void read();
    return () => { live = false; clearTimeout(retry); };
  }, [threadId, turnId, messageId, index, code, rpc, version, connection]);
  if (!snapshot || snapshot.code !== code) return <Original />;
  return <DraftCard code={code} result={snapshot.result} />;
}

export function DraftCard({ code, result }: { code: string; result: DraftResult | "unknown" }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const notices = result === "unknown" ? ["Could not verify the check for this text."] : [
    ...(result.skill === "missing" ? ["No record of reading the writing skill for this reply."] :
      result.skill === "unknown" && result.status !== "checking" ? ["The writing skill read could not be verified."] : []),
    ...result.warnings, ...result.issues,
  ];
  const checking = result !== "unknown" && result.status === "checking";
  const unavailable = result === "unknown" || result.status === "unavailable";
  const clear = !notices.length && !checking && !unavailable;
  const label = unavailable ? "Style check unavailable" : checking ? "Checking style…" :
    notices.length ? "Review before copying" : "No style issues found";
  async function copy() {
    try {
      if (!await experimental_copyToClipboard({ text: code })) throw Error();
      clearTimeout(timer.current);
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), 1800);
    } catch { toast.error("Copy failed. Select the draft and copy it manually."); }
  }
  return <div data-c247-draft="" className="not-prose my-2 min-w-0 overflow-hidden rounded-lg border border-border bg-muted/20">
    <pre className="m-0 max-h-96 overflow-auto whitespace-pre-wrap break-words bg-transparent p-3 font-sans text-sm leading-relaxed text-foreground select-text">{code}</pre>
    <div className={`flex flex-wrap items-start gap-2 border-t border-border px-3 py-2 text-xs ${
      unavailable || notices.length ? "bg-amber-500/5" : "bg-background"}`}>
      <div role="status" aria-live="polite" className="min-w-0 flex-1 basis-48">
        <div className="flex items-center gap-1.5 font-medium text-foreground"
          title={result !== "unknown" ? result.model : undefined}>
          <Icon name={clear ? "CircleCheck" : checking ? "Loading" : "AlertTriangle"}
            className={`size-3.5 shrink-0 ${checking ? "animate-spin" : clear ? "text-emerald-600" : "text-amber-600"}`} aria-hidden="true" />
          {label}
        </div>
        {notices.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4 text-foreground">
          {notices.map((note, i) => <li key={i} className="break-words leading-5">{note}</li>)}
        </ul>}
      </div>
      <button type="button" className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 font-medium whitespace-nowrap hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => void copy()}>
        <Icon name={copied ? "Check" : "Copy"} aria-hidden="true" className="size-3.5" />
        {copied ? "Copied" : clear ? "Copy" : "Copy anyway"}
      </button>
    </div>
  </div>;
}
