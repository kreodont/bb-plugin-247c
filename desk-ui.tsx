import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { toast } from "sonner";
import { useBbNavigate, useRealtime, useRealtimeConnectionState, experimental_NewThreadComposer as NewThreadComposer } from "@get-bb/plugin-sdk/app";
import type { Session, SyncSource, TaskCard } from "./contracts.js";
import { Button } from "./components/ui/button.js";
import { Icon } from "./components/ui/icon.js";
import { cn } from "./lib/utils.js";
import { beginUxAction } from "./ux-client.js";
import { useUxRpc } from "./ux-app.js";

export const ACTIVE = new Set(["starting", "working", "collecting", "review_starting", "reviewing", "repair_starting"]);
const statusNames: Record<Session["status"], string> = { starting: "Starting", working: "In progress", collecting: "Reading the result", review_starting: "Starting verification", reviewing: "Independent verification", repair_starting: "Addressing findings", awaiting_approval: "Awaiting your decision", applied: "Dossier updated", rejected: "Proposal rejected", blocked: "Needs attention", cancelled: "Stopped", completed: "Review completed" };
export function sessionLabel(session: Pick<Session, "mode" | "status"> & Partial<Pick<Session, "extractionRepair">>): string {
  if (session.mode !== "conversation") return statusNames[session.status];
  if (session.extractionRepair && ["collecting", "review_starting", "reviewing"].includes(session.status)) return "Correcting the review";
  return ({ working: "Conversation open", collecting: "Saving the conversation", review_starting: "Starting the review", reviewing: "Reviewing the conversation", applied: "Records saved" } as Partial<Record<Session["status"], string>>)[session.status] ?? statusNames[session.status];
}

// Priority is a quiet marker beside a title. An unset priority shows nothing.
const priorities = [
  { key: "focus", title: "Urgent and important", dot: "bg-red-500" },
  { key: "delegate", title: "Urgent, less important", dot: "bg-orange-500" },
  { key: "plan", title: "Important, not urgent", dot: "bg-yellow-500" },
  { key: "later", title: "Neither urgent nor important", dot: "bg-green-500" },
] as const;
export function priorityFor({ planning }: Pick<TaskCard, "planning">) {
  if (planning.urgent === null || planning.important === null) return undefined;
  return priorities[planning.urgent ? planning.important ? 0 : 1 : planning.important ? 2 : 3];
}
export function PriorityDot({ task }: { task: Pick<TaskCard, "planning"> }) {
  const priority = priorityFor(task);
  return <span role={priority ? "img" : undefined} aria-label={priority?.title} title={priority?.title} className={cn("size-2 shrink-0 rounded-full", priority?.dot)} />;
}
export const date = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
export const textareaClass = "w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm leading-relaxed placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";
export const sourceNames: Record<SyncSource, string> = { gmail: "Gmail", slack: "Slack", jira: "Jira", teams: "Teams", outlook: "Outlook", clickup: "ClickUp" };

export function ErrorNotice({ error, retry }: { error: string | null; retry?: () => void }) {
  if (!error) return null;
  return <div role="alert" className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"><Icon name="AlertCircle" className="mt-0.5 size-4 shrink-0 text-destructive" /><p className="min-w-0 flex-1 whitespace-pre-wrap break-words">{error}</p>{retry && <Button size="sm" variant="ghost" onClick={retry}>Refresh</Button>}</div>;
}
export function Pill({ children, attention = false }: { children: ReactNode; attention?: boolean }) {
  return <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs", attention ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>{children}</span>;
}

export function useSnapshot<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const connection = useRealtimeConnectionState();
  const refresh = useCallback(async () => {
    const sequence = ++generation.current;
    try {
      const value = await load();
      if (mounted.current && sequence === generation.current) { setData(value); setError(null); }
    } catch (cause) { if (mounted.current && sequence === generation.current) setError(cause instanceof Error ? cause.message : String(cause)); }
  }, [load]);
  useEffect(() => { mounted.current = true; void refresh(); return () => { mounted.current = false; generation.current++; }; }, [refresh, connection]);
  useRealtime("desk-changed", refresh);
  useEffect(() => {
    const focus = () => { if (document.visibilityState !== "hidden") void refresh(); };
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    const timer = setInterval(focus, 10000);
    return () => { clearInterval(timer); window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", focus); };
  }, [refresh]);
  return { data, error, refresh };
}

export function ProjectThreadComposer({ purpose = "work", ...props }: ComponentProps<typeof NewThreadComposer> & { purpose?: "work" | "sync" }) {
  const rpc = useUxRpc();
  const load = useCallback(() => rpc.call("threadProject", {}), [rpc]);
  const { data, error, refresh } = useSnapshot(load);
  if (error) return <ErrorNotice error={error} retry={() => void refresh()} />;
  if (!data) return <p role="status" className="text-sm text-muted-foreground">Loading conversation settings…</p>;
  return <NewThreadComposer {...props} defaultProviderId={data.providerId ?? props.defaultProviderId ?? ((purpose === "work" ? data.workProvider : data.syncProvider) || undefined)} defaultModel={data.model ?? props.defaultModel ?? ((purpose === "work" ? data.workModel : data.syncModel) || undefined)} defaultProjectId={data.projectId ?? undefined} defaultEnvironment={data.projectId ? { type: "project-default" } : undefined} onSubmit={request => props.onSubmit({ ...request, executionInputSources: { ...request.executionInputSources, providerId: "explicit", model: "explicit" } })} />;
}

export function useTaskChat() {
  const rpc = useUxRpc(), navigate = useBbNavigate();
  const [openingTask, setOpeningTask] = useState<string | null>(null);
  const opening = useRef(false), chatRequests = useRef(new Map<string, string>()), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function openChat(taskId: string, existing: boolean) {
    if (opening.current) return;
    const finish = beginUxAction(existing ? "chat-open" : "chat-new");
    opening.current = true; setOpeningTask(taskId);
    const requestId = chatRequests.current.get(taskId) ?? crypto.randomUUID(); chatRequests.current.set(taskId, requestId);
    try {
      const session = await rpc.call("openChat", { taskId, requestId });
      if (!session.workerThreadId) throw new Error(session.error || "The chat is still starting. Try again.");
      if (mounted.current) { navigate.toThread(session.workerThreadId); finish("ok"); }
    } catch (cause) { finish("error"); toast.error("Could not open the work chat", { description: cause instanceof Error ? cause.message : String(cause) }); }
    finally { opening.current = false; if (mounted.current) setOpeningTask(null); }
  }
  return { openingTask, openChat };
}

export function Section({ title, count, action, children }: { title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return <section aria-label={title}>
    <div className="mb-2 flex min-h-8 items-center justify-between gap-3 px-1">
      <h2 className="text-sm font-medium">{title}{count !== undefined && <span className="ml-2 font-normal tabular-nums text-muted-foreground">{count}</span>}</h2>{action}
    </div>
    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{children}</ul>
  </section>;
}

/** One row shape for the whole panel: marker, title, one line of context, actions. */
export function Row({ label, marker, title, open, line, meta, actions, children, result }: {
  label?: string; marker?: ReactNode; title: ReactNode; open?: () => void; line?: ReactNode; meta?: ReactNode; actions?: ReactNode; children?: ReactNode;
  /** A search result the arrow keys can reach. */
  result?: boolean;
}) {
  return <li aria-label={label}>
    <div className="flex items-start gap-3 px-4 py-3">
      {marker !== undefined && <span className="flex h-5 w-4 shrink-0 items-center justify-center">{marker}</span>}
      <div className="flex min-w-0 flex-1 flex-wrap items-start justify-end gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_16rem]">
          {open ? <button type="button" data-c247-ux-action="task-open" data-c247-result={result ? "" : undefined} onClick={open} className="line-clamp-2 w-full break-words rounded text-left text-sm font-medium leading-5 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{title}</button>
            : <p className="line-clamp-2 break-words text-sm font-medium leading-5">{title}</p>}
          {line && <div className="mt-0.5 text-xs leading-5 text-muted-foreground">{line}</div>}
        </div>
        {(meta || actions) && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{meta && <span className="text-xs text-muted-foreground">{meta}</span>}{actions}</div>}
      </div>
    </div>
    {children}
  </li>;
}

export function BackLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <Button data-c247-ux-action="back" variant="ghost" size="sm" className="-ml-3 max-w-full text-muted-foreground" onClick={onClick}><Icon name="ChevronLeft" aria-hidden="true" /><span className="truncate">{children}</span></Button>;
}

export function Switch({ label, on, disabled, change }: { label: string; on: boolean; disabled?: boolean; change: () => void }) {
  return <button type="button" role="switch" aria-label={label} aria-checked={on} disabled={disabled} onClick={change} className={cn("inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent px-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50", on ? "justify-end bg-foreground" : "justify-start border-input bg-muted")}><span aria-hidden="true" className={cn("size-3.5 rounded-full", on ? "bg-background" : "bg-muted-foreground")} /></button>;
}
