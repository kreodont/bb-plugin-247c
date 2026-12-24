import { useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { useAutomaticWork } from "./automatic-work-ui.js";
import { Button } from "./components/ui/button.js";
import { Icon } from "./components/ui/icon.js";
import type { IconName } from "./components/ui/icon.js";
import { ErrorNotice, Row, Section, Switch } from "./desk-ui.js";

const marker = (name: IconName) => <Icon name={name} aria-hidden="true" className="size-4 text-muted-foreground" />;

/** What runs behind the tasks. Every tool has one row with its current state,
 * so nothing here needs a visit just to check on it. */
export function SystemPage() {
  const navigate = useBbNavigate();
  const { rpc, state, error, refresh } = useAutomaticWork();
  const [busy, setBusy] = useState(false);
  async function change(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try { await work(); await refresh(); }
    catch (cause) { toast.error("The setting was not changed", { description: cause instanceof Error ? cause.message : String(cause) }); }
    finally { setBusy(false); }
  }
  const go = (path: string) => navigate.toPluginPanel("desk", { subPath: path });
  const toggle = (label: string, on: boolean | undefined, set: () => Promise<unknown>) => <Switch label={label} on={!!on} disabled={!state || busy} change={() => void change(set)} />;
  const open = (label: string, path: string) => <Button size="sm" variant="ghost" aria-label={`Open ${label}`} onClick={() => go(path)}>Open<Icon name="ChevronRight" aria-hidden="true" /></Button>;
  return <div className="h-full min-h-0 overflow-y-auto"><div className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
    <h1 className="sr-only">System</h1>
    <ErrorNotice error={error || null} retry={() => void refresh()} />
    <Section title="Runs on its own">
      <Row label="Automatic work" marker={marker("Zap")} title="Automatic work" open={() => go("automatic")}
        line={<p>{state ? state.enabled ? `New requests open their own chats, up to ${state.maximumWorkers} at once${state.queued ? ` · ${state.queued} queued` : ""}` : "New requests wait for your decision" : "Loading…"}{state?.errors.length ? ` · ${state.errors.length} unresolved` : ""}</p>}
        actions={<>{toggle("Automatic work", state?.enabled, () => rpc.call("automationSet", { enabled: !state?.enabled }))}{open("automatic work", "automatic")}</>} />
      <Row label="Check long waits" marker={marker("Clock")} title="Check long waits" line={<p>After a month in Waiting, reopen the task and ask an agent what is still missing</p>}
        actions={toggle("Check tasks after a month in Waiting", state?.monthlyWaitingChecks, () => rpc.call("monthlyWaitingSet", { enabled: !state?.monthlyWaitingChecks }))} />
    </Section>
    <Section title="Tools">
      <Row label="Backlog review" marker={marker("ListTodo")} title="Backlog review" open={() => go("backlog")} line={<p>Ask an agent which tasks can be closed and which still need work</p>} actions={open("backlog review", "backlog")} />
      <Row label="Notes" marker={marker("FileText")} title="Notes" open={() => go("knowledge")} line={<p>Knowledge saved from chats and imported documents</p>} actions={open("notes", "knowledge")} />
    </Section>
  </div></div>;
}
