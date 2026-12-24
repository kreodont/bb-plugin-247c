import { useCallback, useEffect, useRef, useState } from "react";
import { useBbNavigate, useRealtime, useRpc, type PluginThreadHeaderActionProps } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./contracts.js";
import { toast } from "sonner";
import { Button } from "./components/ui/button.js";
import { Icon } from "./components/ui/icon.js";
import { BackLink, Row, Section } from "./desk-ui.js";
import { threadActionClass } from "./thread-action-style.js";
import type { automationStateSchema } from "./automation-contracts.js";
import type { z } from "zod";

export function useAutomaticWork() {
  const rpc = useRpc<typeof rpcContract>(), [state, setState] = useState<z.infer<typeof automationStateSchema>>(), [error, setError] = useState("");
  const mounted = useRef(true);
  const refresh = useCallback(async () => {
    try { const value = await rpc.call("automationState", {}); if (mounted.current) { setState(value); setError(""); } }
    catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause)); }
  }, [rpc]);
  useEffect(() => { mounted.current = true; void refresh(); const timer = setInterval(() => void refresh(), 10000); return () => { mounted.current = false; clearInterval(timer); }; }, [refresh]);
  useRealtime("desk-changed", refresh);
  return { rpc, state, error, refresh };
}
const stateNames: Record<string, string> = { working: "Working", needs_input: "Needs your input", ready: "Ready for you to finish", reviewing: "Reviewing" };
export function AutomaticWorkPage() {
  const { rpc, state, error, refresh } = useAutomaticWork(), navigate = useBbNavigate();
  const [busy, setBusy] = useState(false);
  async function act(work: () => Promise<unknown>) {
    if (busy) return; setBusy(true);
    try { await work(); await refresh(); } catch (cause) { toast.error("Automatic work needs attention", { description: cause instanceof Error ? cause.message : String(cause) }); } finally { setBusy(false); }
  }
  const openTask = (id?: string) => id ? () => navigate.toPluginPanel("desk", { subPath: id }) : undefined;
  const chat = (threadId: string | null) => threadId && <Button size="sm" variant="ghost" onClick={() => navigate.toThread(threadId)}>Open chat</Button>;
  // A stopped session is already listed with its reason under Unresolved.
  const sessions = state?.sessions.filter(item => item.state !== "blocked") ?? [];
  return <div className="h-full overflow-y-auto"><div className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
    <BackLink onClick={() => navigate.toPluginPanel("desk", { subPath: "system" })}>System</BackLink>
    <div className="space-y-2"><div className="flex items-center justify-between gap-3"><h1 className="text-xl font-medium">Automatic work</h1><Button size="sm" disabled={!state || busy} variant={state?.enabled ? "outline" : "default"} onClick={() => void act(() => rpc.call("automationSet", { enabled: !state?.enabled }))}>{state?.enabled ? "Turn off" : "Turn on"}</Button></div>
      <p className="text-sm leading-relaxed text-muted-foreground">New incoming changes are accepted and work chats start automatically, up to {state?.maximumWorkers ?? 2} at once. Sessions stay open until you choose Finish session or Finish without time. Reported time always waits for your confirmation, and external writes need your approval in the chat.</p>
      <p className="text-sm leading-relaxed text-muted-foreground">Turning this off stops new launches and automatic approvals. Running responses can finish.</p></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {Boolean(state?.queued) && <p role="status" className="text-sm">{state!.queued} {state!.queued === 1 ? "update" : "updates"} queued</p>}
    {Boolean(state?.errors.length) && <Section title="Unresolved" count={state!.errors.length}>{state!.errors.map(item => <Row key={item.id} label={item.title ?? item.message} marker={<Icon name="AlertCircle" aria-hidden="true" className="size-4 text-destructive" />} title={item.title ?? "Automatic work"} open={openTask(item.taskId)}
      line={<p className="whitespace-pre-wrap break-words">{item.message}</p>} meta={item.closed ? "Closed task" : undefined}
      actions={<>{chat(item.threadId)}{item.dismissible && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => rpc.call("automationDismiss", { id: item.id }))}>Dismiss</Button>}{item.retryable && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => rpc.call("automationRetry", { id: item.id }))}>Retry</Button>}</>} />)}</Section>}
    {sessions.length > 0 && <Section title="Chats" count={sessions.length}>{sessions.map(item => <Row key={item.sessionId} label={item.title} title={item.title} open={openTask(item.taskId)} line={<p>{stateNames[item.state] ?? "Reviewing"}{item.note ? ` · ${item.note}` : ""}</p>} actions={chat(item.threadId)} />)}</Section>}
    {Boolean(state?.paused.length) && <Section title="Paused" count={state!.paused.length}>{state!.paused.map(item => <Row key={item.taskId} label={item.title} title={item.title} open={openTask(item.taskId)} line={<p>Planned for {item.until}. Waits until you continue.</p>}
      actions={<Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => { const session = await rpc.call("openChat", { taskId: item.taskId, requestId: crypto.randomUUID() }); if (session.workerThreadId) navigate.toThread(session.workerThreadId); })}>Resume chat</Button>} />)}</Section>}
  </div></div>;
}
export function ThreadFinishWithoutTimeAction({ threadId, isCompactViewport }: PluginThreadHeaderActionProps) {
  const rpc = useRpc<typeof rpcContract>(), [visible, setVisible] = useState(false), [busy, setBusy] = useState(false), [sessionId, setSessionId] = useState("");
  const refresh = useCallback(async () => { const { session } = await rpc.call("threadSession", { threadId }); setVisible(session?.mode === "conversation" && session.workerThreadId === threadId && session.status === "working"); setSessionId(session?.id ?? ""); }, [rpc, threadId]);
  useEffect(() => { void refresh().catch(() => setVisible(false)); }, [refresh]);
  useRealtime("desk-changed", () => void refresh().catch(() => setVisible(false)));
  if (!visible) return null;
  return <Button size="sm" variant="outline" className={threadActionClass("pinned", isCompactViewport)} aria-label="Finish without time" aria-description="Finish and review this session with 0 reported minutes. Existing reported time stays unchanged." disabled={busy} onClick={async () => {
    if (busy) return; setBusy(true);
    try { await rpc.call("finish", { sessionId, withoutTime: true }); toast.success("Finishing without time", { description: "Results will be reviewed with 0 reported minutes for this session." }); }
    catch (cause) { toast.error("Could not finish session", { description: cause instanceof Error ? cause.message : String(cause) }); }
    finally { setBusy(false); void refresh(); }
  }}><Icon name="Check" />{!isCompactViewport && (busy ? "Finishing…" : "Finish without time")}</Button>;
}
