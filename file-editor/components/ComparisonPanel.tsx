import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRpc, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import type * as Monaco from "monaco-editor";
import type { editorRpcContract } from "../contracts.js";
import { forgetEditor, markEditorActive, type ActiveEditor } from "../lib/editor-commands.js";
import { languageForPath } from "../lib/languages.js";
import { overflowWidgetsNode } from "../lib/monaco-loader.js";
import { cn } from "../lib/utils.js";
import { ChangeCount, controlStyle, DiffModes, DiffNavigation, useDiffView } from "./DiffControls.js";
import { FileBrowser } from "./FileBrowser.js";

type Original = { kind: "opened" | "disk" } | { kind: "file"; path: string };
type Snapshot = { target: Original } & ({ content: string; path: string } | { error: string });
type Stats = { changes: number; additions: number; deletions: number };

function countLines(start: number, end: number) {
  // Monaco uses an end line of zero for the empty side of an insert/delete.
  return end === 0 ? 0 : end - start + 1;
}

export function ComparisonPanel({ active, opened, conflict, path, source, monaco, background, save }: {
  active: ActiveEditor;
  opened: string;
  conflict: boolean;
  path: string;
  source: PluginFileOpenerProps["source"];
  monaco: typeof Monaco;
  background: string | null;
  save: () => void;
}) {
  const rpc = useRpc<typeof editorRpcContract>();
  const layout = useDiffView();
  const { panel, view, wrap, width } = layout;
  const showOverview = width >= 600;
  const [target, setTarget] = useState<Original>({ kind: conflict ? "disk" : "opened" });
  const [draft, setDraft] = useState("");
  const [browse, setBrowse] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const diff = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null);

  useEffect(() => {
    if (target.kind === "opened") {
      setSnapshot({ target, content: opened, path: active.absolutePath });
      return;
    }
    if (target.kind === "file" && !target.path) return;
    let cancelled = false;
    void rpc.call("editorRead", { path, source, ...(target.kind === "file" ? { comparisonPath: target.path } : {}) })
      .then(file => {
        if (cancelled) return;
        setSnapshot(file.kind === "text"
          ? { target, content: file.content, path: file.absolutePath }
          : { target, error: file.reason });
      })
      .catch((error: unknown) => {
        if (!cancelled) setSnapshot({ target, error: error instanceof Error ? error.message : "Could not read the original file." });
      });
    return () => { cancelled = true; };
  }, [active, opened, path, rpc, source, target]);

  const original = snapshot?.target === target ? snapshot : null;
  useLayoutEffect(() => {
    setStats(null);
    setFailure(null);
    const modified = active.editor.getModel();
    if (!container.current || !modified || !original || "error" in original) return;

    // Share the live buffer. The original editor retains ownership of its undo
    // stack, autosave controller and optimistic write version throughout.
    const model = monaco.editor.createModel(original.content, languageForPath(original.path));
    let instance: Monaco.editor.IStandaloneDiffEditor | undefined;
    try {
      instance = monaco.editor.createDiffEditor(container.current, {
        originalEditable: false,
        originalAriaLabel: "Original version, read only",
        modifiedAriaLabel: "Current file, editable",
        automaticLayout: true,
        useInlineViewWhenSpaceIsLimited: false,
        ignoreTrimWhitespace: false,
        renderMarginRevertIcon: false,
        renderGutterMenu: false,
        hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 6 },
        minimap: { enabled: false },
        lineNumbersMinChars: 3,
        scrollBeyondLastLine: false,
        fontSize: 12,
        lineHeight: 20,
        fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono") || undefined,
        fixedOverflowWidgets: true,
        overflowWidgetsDomNode: overflowWidgetsNode(),
      });
      const editor = instance;
      diff.current = editor;
      const right = editor.getModifiedEditor();
      const focus = () => markEditorActive({ ...active, editor: right });
      right.onDidFocusEditorWidget(focus);
      right.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, save);
      let first = true;
      editor.onDidUpdateDiff(() => {
        const changes = editor.getLineChanges();
        if (!changes) return;
        const counts = { changes: changes.length, additions: 0, deletions: 0 };
        for (const change of changes) {
          counts.additions += countLines(change.modifiedStartLineNumber, change.modifiedEndLineNumber);
          counts.deletions += countLines(change.originalStartLineNumber, change.originalEndLineNumber);
        }
        setStats(counts);
        if (first && changes.length) editor.revealFirstDiff();
        first = false;
      });
      editor.setModel({ original: model, modified });
      focus();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not compare these files.");
    }
    return () => {
      diff.current = null;
      if (instance) {
        forgetEditor(instance.getModifiedEditor());
        instance.setModel(null);
        instance.dispose();
      }
      model.dispose();
    };
  }, [active, original, monaco, save]);

  useLayoutEffect(() => {
    diff.current?.updateOptions({
      renderSideBySide: view === "split",
      renderOverviewRuler: showOverview,
      diffWordWrap: wrap ? "on" : "off",
    });
  }, [original, view, wrap, showOverview]);

  const chooseFile = (name: string) => {
    setDraft(name);
    setTarget({ kind: "file", path: name });
    setBrowse(false);
  };
  const error = failure ?? (original && "error" in original ? original.error : null);
  const choosing = target.kind === "file" && !target.path;
  const selectedFile = target.kind === "file" && original && "path" in original ? original.path : null;
  return (
    <div ref={panel} className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-border text-xs text-foreground">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface-recessed px-3 py-1">
        <label className="flex items-center gap-1 text-muted-foreground">
          Original
          <select aria-label="Original" className="h-6 cursor-pointer rounded border border-border bg-transparent px-1 text-foreground"
            value={target.kind} onChange={(event) => {
              const kind = event.currentTarget.value;
              setBrowse(kind === "file");
              setTarget(kind === "file" ? { kind, path: "" } : { kind: kind === "disk" ? "disk" : "opened" });
            }}>
            <option value="opened">When opened</option>
            <option value="disk">On disk</option>
            <option value="file">Another file…</option>
          </select>
        </label>
        {target.kind === "disk" && (
          <button type="button" className={controlStyle} onClick={() => setTarget({ kind: "disk" })}>Re-read disk</button>
        )}
        <span role="status" className="flex items-center gap-1 text-muted-foreground">
          {error || choosing ? null : !stats ? "Comparing…" : stats.changes === 0 ? "No changes" : (
            <>
              <ChangeCount {...stats} />
              <DiffNavigation unit="change" previous={() => diff.current?.goToDiff("previous")} next={() => diff.current?.goToDiff("next")} />
            </>
          )}
        </span>
        <DiffModes layout={layout} />
      </div>
      {target.kind === "file" && (!selectedFile || browse) && (
        <form className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-3 py-1"
          onSubmit={(event) => { event.preventDefault(); if (draft) chooseFile(draft); }}>
          <input aria-label="Original file path" spellCheck={false} value={draft} onChange={event => setDraft(event.currentTarget.value)}
            placeholder={source.kind === "host" ? "File path on this machine" : source.kind === "workspace" ? "Path in this workspace" : "Path in thread storage"}
            className="h-7 min-w-24 flex-1 rounded border border-border bg-transparent px-2 font-mono focus-visible:ring-1 focus-visible:ring-ring" />
          <button type="button" className={controlStyle} aria-pressed={browse} onClick={() => setBrowse(value => !value)}>Browse</button>
          <button type="submit" className={cn(controlStyle, "border border-border")} disabled={!draft}>Load</button>
        </form>
      )}
      {browse && <FileBrowser source={source} path={path} background={background} onOpenFile={chooseFile} onClose={() => setBrowse(false)} />}
      {error && <div role="alert" className="p-3 text-destructive">{error}</div>}
      {choosing && !browse && <div className="p-3 text-muted-foreground">Choose the original file to compare it with the current editor.</div>}
      {selectedFile && (
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1 font-mono text-muted-foreground">
          <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left text-file-accent hover:underline"
            title={selectedFile} aria-label="Change original file" aria-expanded={browse} onClick={() => setBrowse(value => !value)}>
            <bdi dir="rtl" className="truncate text-left"><bdi>{selectedFile}</bdi></bdi>
            <svg viewBox="0 0 16 16" className="size-3 shrink-0" fill="none" aria-hidden>
              <path d="m3 6 5 5 5-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
          <span aria-hidden>→</span>
          <bdi dir="rtl" className="flex-1 truncate text-left" title={active.absolutePath}><bdi>{active.absolutePath}</bdi></bdi>
        </div>
      )}
      <div ref={container} className="min-h-0 min-w-0 flex-1 overflow-hidden" />
    </div>
  );
}
