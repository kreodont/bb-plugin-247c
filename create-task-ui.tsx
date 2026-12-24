import { useRef, useState, type FormEvent } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./contracts.js";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { Input } from "./components/ui/input.js";
import { ErrorNotice, textareaClass } from "./desk-ui.js";

export function CreateTaskDialog({ done, close }: { done: (id: string) => void; close: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const [title, setTitle] = useState(""), [description, setDescription] = useState("");
  const [primarySourceUrl, setPrimarySourceUrl] = useState(""), [customer, setCustomer] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const requestId = useRef(crypto.randomUUID());
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true); setError(null);
    try { const task = await rpc.call("create", { title, description, ...(customer.trim() ? { customer: customer.trim() } : {}), ...(primarySourceUrl.trim() ? { primarySourceUrl: primarySourceUrl.trim() } : {}), requestId: requestId.current }); done(task.id); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  const optional = <span className="text-muted-foreground">· optional</span>;
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" hideCloseButton={busy}>
    <DialogTitle className="text-base">New task</DialogTitle>
    <DialogDescription className="sr-only">Create a task with its first context.</DialogDescription>
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5"><label className="block text-sm" htmlFor="task-title">What result do you need?</label>
        <Input id="task-title" autoFocus required maxLength={200} value={title} onChange={event => setTitle(event.target.value)} placeholder="For example, prepare a moving plan" /></div>
      <div className="space-y-1.5"><label className="block text-sm" htmlFor="task-context">What should we know? {optional}</label>
        <textarea id="task-context" className={textareaClass} rows={3} maxLength={12000} value={description} onChange={event => setDescription(event.target.value)} placeholder="Why this matters, what you already know, and any constraints…" /></div>
      <div className="space-y-1.5"><label className="block text-sm" htmlFor="task-source">Primary source {optional}</label>
        <Input id="task-source" type="url" maxLength={4096} value={primarySourceUrl} onChange={event => setPrimarySourceUrl(event.target.value)} placeholder="https://…" aria-describedby="task-source-help" />
        <p id="task-source-help" className="text-xs text-muted-foreground">The original message, issue or document. Its chats get a direct link.</p></div>
      <div className="space-y-1.5"><label className="block text-sm" htmlFor="task-customer">Customer {optional}</label>
        <Input id="task-customer" maxLength={200} value={customer} onChange={event => setCustomer(event.target.value)} placeholder="Customer name" /></div>
      <ErrorNotice error={error} />
      <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={close} disabled={busy}>Cancel</Button><Button type="submit" disabled={busy || !title.trim()}>{busy ? "Saving…" : "Create task"}</Button></div>
    </form>
  </DialogContent></Dialog>;
}
