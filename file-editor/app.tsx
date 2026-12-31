import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  type PluginAppBuilder,
  experimental_Diff as Diff,
  experimental_SourceCode as Source,
  experimental_useCodeTheme,
  useSettings,
  useRpc,
  type PluginFileOpenerProps,
} from "@get-bb/plugin-sdk/app";
import type * as MonacoNs from "monaco-editor";
import type { editorRpcContract } from "./contracts.js";
import { toast } from "sonner";
import { CLAIMED_EXTENSIONS, languageForPath } from "./lib/languages.js";
import { highlightsForFile } from "./lib/highlight-rules.js";
import {
  loadMonaco,
  overflowWidgetsNode,
  setOverflowWidgetsTheme,
} from "./lib/monaco-loader.js";
import { applyCodeTheme, editorBackground } from "./lib/monaco-theme.js";
import { cn } from "./lib/utils.js";
import { FileToolbar, type SaveIndicator } from "./components/FileToolbar.js";
import { FileBrowser } from "./components/FileBrowser.js";
import { ComparisonPanel } from "./components/ComparisonPanel.js";
import { PatchPanel } from "./components/PatchPanel.js";
import { OpenPatchWindow } from "./window-links.js";
import { isPatchPath, parsePatch, patchPreview, type PatchFile, type PatchPreview } from "./lib/patch.js";
import {
  EDITOR_COMMANDS,
  copy,
  type ActiveEditor,
  forgetEditor,
  isCommandAvailable,
  markEditorActive,
  runEditorCommand,
} from "./lib/editor-commands.js";

import { SaveController, type SaveState } from "./lib/save-controller.js";

function revealLineRange(
  editor: MonacoNs.editor.IStandaloneCodeEditor,
  lineRange: PluginFileOpenerProps["experimental_lineRange"],
) {
  const model = editor.getModel();
  if (lineRange == null || model === null) return;
  const startLineNumber = Math.min(
    lineRange.startLineNumber,
    model.getLineCount(),
  );
  const endLineNumber = Math.min(lineRange.endLineNumber, model.getLineCount());
  const selection = {
    startLineNumber,
    startColumn: 1,
    endLineNumber,
    endColumn: model.getLineMaxColumn(endLineNumber),
  };
  editor.setSelection(selection);
  editor.revealRangeInCenter(selection);
}

function MonacoFileOpener({
  path,
  source: location,
  Original,
  experimental_lineRange,
}: PluginFileOpenerProps) {
  // BB can reissue a line link with an equivalent source object. Keep the
  // buffer, undo history and comparison alive when the actual target is stable.
  const { kind, projectId, environmentId, threadId, experimental_hostId } = location;
  const source = useMemo(() => ({
    kind, projectId, environmentId, threadId,
    ...(experimental_hostId === undefined ? {} : { experimental_hostId }),
  }), [kind, projectId, environmentId, threadId, experimental_hostId]);
  const rpc = useRpc<typeof editorRpcContract>();
  const jsonHighlights = useSettings().values?.jsonHighlights;
  const codeTheme = experimental_useCodeTheme();
  const codeThemeRef = useRef(codeTheme);
  codeThemeRef.current = codeTheme;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const monacoRef = useRef<typeof MonacoNs | null>(null);
  const editorRef = useRef<MonacoNs.editor.IStandaloneCodeEditor | null>(null);

  const navigationRef = useRef({ path, lineRange: experimental_lineRange });

  const [activePath, setActivePath] = useState(path);
  const [displayPath, setDisplayPath] = useState(path);
  useEffect(() => setActivePath(path), [path]);

  const controllerRef = useRef<SaveController | null>(null);
  const refreshingRef = useRef(false);
  const [autoSave, setAutoSave] = useState(true);
  const saveStateRef = useRef<SaveState>({ kind: "clean" });

  const [saveState, setSaveStateValue] = useState<SaveState>({ kind: "clean" });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isRevealing, setIsRevealing] = useState(false);
  const [pendingDiscard, setPendingDiscard] = useState(false);
  const [isFilesOpen, setIsFilesOpen] = useState(false);
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [preview, setPreview] = useState<PatchPreview | null>(null);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [status, setStatus] = useState<
    | { kind: "loading" }
    | { kind: "preview"; openRaw: (line?: number) => void }
    | { kind: "ready"; active: ActiveEditor; opened: string; bundle: Awaited<ReturnType<typeof loadMonaco>>; path: string; source: PluginFileOpenerProps["source"] }
    | { kind: "delegate"; reason: string }
    | { kind: "error"; message: string }
  >({ kind: "loading" });

  const setSaveState = useCallback((next: SaveState) => {
    saveStateRef.current = next;
    setSaveStateValue(next);
  }, []);

  const save = useCallback(() => controllerRef.current?.save(), []);
  const loadVersions = useCallback((file: PatchFile) => rpc.call("editorFullFile", {
    path: activePath, source, line: file.startLine, section: file.patch,
  }), [activePath, source, rpc]);
  const reveal = async () => {
    if (isRevealing) return;
    setIsRevealing(true);
    try { await rpc.call("editorReveal", { path: activePath, source }); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not open the file location"); }
    finally { setIsRevealing(false); }
  };

  const reloadFromDisk = useCallback(async () => {
    const editor = editorRef.current;
    const controller = controllerRef.current;
    if (!editor || !controller || refreshingRef.current || saveStateRef.current.kind === "saving") return;
    refreshingRef.current = true;
    controller.setPaused(true);
    setIsRefreshing(true);
    const previousContent = editor.getValue();
    try {
      const file = await rpc.call("editorRead", { path: activePath, source });
      if (controllerRef.current !== controller) return;
      if (editor.getValue() !== previousContent) {
        controller.fail("You edited the file while it was reloading. Your changes were kept. Reload again or click Save.");
        return;
      }
      if (file.kind !== "text") {
        controller.fail("This file can no longer be loaded as text. Your changes were kept.");
        return;
      }
      editor.setValue(file.content);
      setPreview(current => current === null ? null : patchPreview(parsePatch(file.content, activePath)));
      controller.acceptDisk(file.sha256);
    } catch {
      if (controllerRef.current === controller) {
        controller.fail("Reload failed. Your changes are still in the editor.");
      }
    } finally {
      if (controllerRef.current === controller) {
        refreshingRef.current = false;
        controller.setPaused(false);
        setIsRefreshing(false);
      }
    }
  }, [activePath, rpc, source]);

  const openFromTree = useCallback(
    (next: string) => {
      if (next === activePath || refreshingRef.current || saveStateRef.current.kind === "saving") return;
      if (saveStateRef.current.kind !== "clean") {
        controllerRef.current?.setPaused(true);
        setPendingOpen(next);
        return;
      }
      setActivePath(next);
    },
    [activePath],
  );

  const requestRefresh = useCallback(() => {
    if (refreshingRef.current || saveStateRef.current.kind === "saving") return;
    if (saveStateRef.current.kind !== "clean") {
      controllerRef.current?.setPaused(true);
      setPendingDiscard(true);
      return;
    }
    void reloadFromDisk();
  }, [reloadFromDisk]);

  useEffect(() => {
    let disposed = false;
    setStatus({ kind: "loading" });
    setComparing(false);
    setPreview(null);
    setDisplayPath(activePath);
    setSaveState({ kind: "clean" });
    setAutoSave(true);
    setPendingOpen(null);
    setPendingDiscard(false);
    refreshingRef.current = false;
    setIsRefreshing(false);

    const read = rpc.call("editorRead", { path: activePath, source });
    const fail = (error: unknown) => {
      if (!disposed) setStatus({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not open this file",
      });
    };
    const openRaw = async (line?: number) => {
      if (disposed) return;
      const requested = navigationRef.current;
      setPreview(null);
      setStatus({ kind: "loading" });
      try {
        const [{ baseUrl }, file] = await Promise.all([
          rpc.call("editorAssets"),
          read,
        ]);
        if (disposed) return;
        if (file.kind === "unsupported") {
          setStatus({ kind: "delegate", reason: file.reason });
          return;
        }
        setDisplayPath(file.absolutePath);

        const bundle = await loadMonaco(baseUrl);
        const { monaco } = bundle;
        if (disposed) return;
        const container = containerRef.current;
        if (!container) return;
        monacoRef.current = monaco;

        const applied = applyCodeTheme(monaco, codeThemeRef.current);
        setOverflowWidgetsTheme(applied.base);
        const editor = monaco.editor.create(container, {
          value: file.content,
          language: languageForPath(activePath),
          automaticLayout: true,
          lineNumbers: "on",
          theme: applied.name,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          fontSize: 12,
          lineHeight: 20,
          fontFamily:
            getComputedStyle(document.documentElement).getPropertyValue(
              "--font-mono",
            ) || undefined,
          fixedOverflowWidgets: true,
          overflowWidgetsDomNode: overflowWidgetsNode(),
        });
        editorRef.current = editor;
        const controller = new SaveController({
          initialSha256: file.sha256,
          readContent: () => editor.getValue(),
          write: (content, expectedSha256) => rpc.call("editorWrite", {
            path: activePath, source, content, expectedSha256,
          }),
          onState: setSaveState,
        });
        controllerRef.current = controller;
        const latest = navigationRef.current;
        const target = activePath === latest.path ? latest.lineRange : null;
        // The user can follow another file link while Monaco is loading.
        const redirected = requested !== latest && target && isPatchPath(activePath)
          ? patchPreview(parsePatch(file.content, activePath), target) : null;
        if (redirected) {
          setPreview(redirected);
        } else if (line && requested === latest) {
          revealLineRange(editor, { startLineNumber: line, endLineNumber: line });
        } else revealLineRange(editor, target);
        const active = {
          editor,
          absolutePath: file.absolutePath,
          relativePath: file.relativePath,
        };
        markEditorActive(active);
        editor.onDidFocusEditorWidget(() => markEditorActive(active));
        setStatus({ kind: "ready", active, opened: file.content, bundle, path: activePath, source });

        editor.onDidChangeModelContent(() => controller.changed());
        editor.addCommand(
          monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
          () => void controller.save(),
        );
      } catch (error) {
        fail(error);
      }
    };

    // Reviewing a worker report needs neither Monaco nor a save controller.
    // Reuse the exact same read and checksum if the user later opens Raw.
    if (isPatchPath(activePath)) {
      void read.then(file => {
        if (disposed) return;
        if (file.kind === "unsupported") setStatus({ kind: "delegate", reason: file.reason });
        else {
          const navigation = navigationRef.current;
          const next = patchPreview(parsePatch(file.content, activePath), activePath === navigation.path ? navigation.lineRange : null);
          if (!next) return void openRaw();
          setDisplayPath(file.absolutePath);
          setPreview(next);
          setStatus({ kind: "preview", openRaw });
        }
      }).catch(fail);
    } else void openRaw();

    return () => {
      disposed = true;
      controllerRef.current?.dispose();
      controllerRef.current = null;
      if (editorRef.current) forgetEditor(editorRef.current);
      editorRef.current?.getModel()?.dispose();
      editorRef.current?.dispose();
      editorRef.current = null;
    };
  }, [activePath, rpc, setSaveState, source, previewRevision]);

  const deferred = status.kind === "preview" ? status.openRaw : null;
  useEffect(() => {
    const previous = navigationRef.current;
    if (previous.path === path && previous.lineRange === experimental_lineRange) return;
    navigationRef.current = { path, lineRange: experimental_lineRange };
    if (!experimental_lineRange) return;
    if (activePath !== path) {
      if (previous.path === path) openFromTree(path);
      return;
    }
    const editor = editorRef.current;
    if (isPatchPath(path)) {
      const review = preview?.review ?? (editor && parsePatch(editor.getValue(), path));
      const next = review && patchPreview(review, experimental_lineRange);
      if (next) {
        setPreview(next);
        return;
      }
      if (deferred) return void deferred();
    }
    if (editor) {
      setComparing(false);
      setPreview(null);
      revealLineRange(editor, experimental_lineRange);
    }
  }, [activePath, path, experimental_lineRange, deferred, openFromTree, preview]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (monaco === null) return;
    const applied = applyCodeTheme(monaco, codeTheme);
    editorRef.current?.updateOptions({ theme: applied.name });
    setOverflowWidgetsTheme(applied.base);
  }, [codeTheme, status]);

  const ready = status.kind === "ready" && status.path === activePath && status.source === source ? status : null;
  // Changing rules must never recreate a buffer or discard unsaved edits.
  // Release the decorations before the editor's passive effect disposes its model.
  useLayoutEffect(() => {
    if (!ready) return;
    const rules = highlightsForFile(ready.active.absolutePath, jsonHighlights);
    if (rules.length) return ready.bundle.highlightJson(ready.active.editor, rules);
  }, [ready, jsonHighlights]);

  if (status.kind === "delegate") return <Original />;
  const available = !!ready || !!deferred;
  const patch = isPatchPath(activePath);
  const selectedFile = preview && "files" in preview.review ? preview.review.files[preview.index] : undefined;
  const saved = saveState.kind === "clean" && !isRefreshing;
  const mode = preview !== null ? "patch" : comparing ? "compare" : "edit";
  const showEditor = (line?: number) => {
    if (deferred) return deferred(line);
    setComparing(false);
    setPreview(null);
    if (ready) {
      markEditorActive(ready.active);
      if (line) revealLineRange(ready.active.editor, { startLineNumber: line, endLineNumber: line });
    }
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {isFilesOpen ? (
        <FileBrowser
          path={activePath}
          source={source}
          background={editorBackground(codeTheme.theme)}
          onClose={() => setIsFilesOpen(false)}
          onOpenFile={openFromTree}
        />
      ) : null}
      <FileToolbar
        path={displayPath}
        mode={mode}
        isPatch={patch}
        canSwitch={available && !isRefreshing && !pendingDiscard && pendingOpen === null}
        onSwitch={() => {
          if (mode !== "edit") return showEditor(selectedFile?.startLine);
          if (!ready) return;
          if (patch) {
            const review = parsePatch(ready.active.editor.getValue(), activePath);
            const cursor = ready.active.editor.getPosition()?.lineNumber ?? 1;
            const index = "files" in review ? review.files.filter(file => file.startLine <= cursor).length - 1 : 0;
            setPreview({ review, index: Math.max(0, index) });
          } else {
            setIsFilesOpen(false);
            setComparing(true);
          }
        }}
        indicator={indicatorFor(saveState, status)}
        isRefreshing={isRefreshing}
        canReload={available && saveState.kind !== "saving"}
        canSave={status.kind === "ready" && !isRefreshing && !pendingDiscard && pendingOpen === null && (saveState.kind === "dirty" || saveState.kind === "error")}
        onSave={() => void save()}
        autoSave={autoSave}
        canAutoSave={status.kind === "ready" && !isRefreshing}
        onAutoSaveChange={(enabled) => {
          setAutoSave(enabled);
          controllerRef.current?.setAutoSave(enabled);
        }}
        onRefresh={deferred ? () => setPreviewRevision(value => value + 1) : requestRefresh}
        isFilesOpen={isFilesOpen}
        onToggleFiles={() => setIsFilesOpen((open) => !open)}
        canReveal={available}
        isRevealing={isRevealing}
        onReveal={() => void reveal()}
      />
      <Notice
        onDiscardCancel={() => {
          setPendingDiscard(false);
          controllerRef.current?.setPaused(false);
        }}
        onDiscardConfirm={() => {
          setPendingDiscard(false);
          void reloadFromDisk();
        }}
        onOpenCancel={() => {
          setPendingOpen(null);
          controllerRef.current?.setPaused(false);
        }}
        onOpenConfirm={() => {
          const next = pendingOpen;
          setPendingOpen(null);
          if (next !== null) setActivePath(next);
        }}
        onOverwrite={() => void controllerRef.current?.save(true)}
        onReload={() => void reloadFromDisk()}
        pendingDiscard={pendingDiscard}
        pendingOpen={pendingOpen}
        saveState={saveState}
        status={status}
      />
      {available && preview !== null && (
        <PatchPanel key={activePath} path={displayPath} preview={preview} onRaw={showEditor}
          Diff={Diff} Source={Source} loadVersions={loadVersions} onCopy={link => void copy(link, "File diff link copied")}
          actions={selectedFile && <OpenPatchWindow path={displayPath} line={selectedFile.startLine} saved={saved} />}
          canCopy={saved}
          onSelect={index => setPreview({ ...preview, index })} />
      )}
      {ready && comparing && (
        <ComparisonPanel active={ready.active} opened={ready.opened} monaco={ready.bundle.monaco}
          path={activePath} source={source} conflict={saveState.kind === "conflict"}
          background={editorBackground(codeTheme.theme)} save={save} />
      )}
      <div ref={containerRef} className="min-h-0 min-w-0 flex-1" style={{ display: mode === "edit" ? undefined : "none" }} />
    </div>
  );
}

function indicatorFor(
  saveState: SaveState,
  status: { kind: string },
): SaveIndicator {
  if (status.kind === "error") return "error";
  switch (saveState.kind) {
    case "saving":
      return "saving";
    case "dirty":
      return "dirty";
    case "error":
    case "conflict":
      return "error";
    default:
      return "clean";
  }
}

function Notice({
  onDiscardCancel,
  onDiscardConfirm,
  onOpenCancel,
  onOpenConfirm,
  onOverwrite,
  onReload,
  pendingDiscard,
  pendingOpen,
  saveState,
  status,
}: {
  onDiscardCancel: () => void;
  onDiscardConfirm: () => void;
  onOpenCancel: () => void;
  onOpenConfirm: () => void;
  onOverwrite: () => void;
  onReload: () => void;
  pendingDiscard: boolean;
  pendingOpen: string | null;
  saveState: SaveState;
  status: { kind: string; message?: string };
}) {
  if (status.kind === "error") {
    return <NoticeRow tone="error">{status.message}</NoticeRow>;
  }
  if (pendingOpen !== null) {
    return (
      <NoticeRow tone="warning">
        Open {pendingOpen.split("/").at(-1)} and discard your unsaved changes?
        <NoticeAction onClick={onOpenConfirm}>Discard and open</NoticeAction>
        <NoticeAction onClick={onOpenCancel}>Cancel</NoticeAction>
      </NoticeRow>
    );
  }
  if (pendingDiscard) {
    return (
      <NoticeRow tone="warning">
        Reload from disk and discard your unsaved changes?
        <NoticeAction onClick={onDiscardConfirm}>Discard</NoticeAction>
        <NoticeAction onClick={onDiscardCancel}>Cancel</NoticeAction>
      </NoticeRow>
    );
  }
  if (saveState.kind === "conflict") {
    return (
      <NoticeRow tone="error">
        This file changed on disk since you opened it.
        <NoticeAction onClick={onReload}>Reload</NoticeAction>
        <NoticeAction onClick={onOverwrite}>Overwrite</NoticeAction>
      </NoticeRow>
    );
  }
  if (saveState.kind === "error") {
    return <NoticeRow tone="error">{saveState.message}</NoticeRow>;
  }
  return null;
}

function NoticeRow({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone: "error" | "warning";
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex shrink-0 items-center gap-2 px-4 py-1.5 text-xs",
        tone === "error"
          ? "bg-destructive/10 text-destructive"
          : "bg-surface-recessed text-foreground",
      )}
    >
      {children}
    </div>
  );
}

function NoticeAction({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="cursor-pointer rounded-sm font-medium underline underline-offset-2 hover:opacity-80 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
    >
      {children}
    </button>
  );
}

export function registerFileEditor(app: PluginAppBuilder) {
  app.slots.fileOpener({
    id: "file-editor",
    title: "247C File Editor",
    extensions: CLAIMED_EXTENSIONS,
    component: MonacoFileOpener,
  });

  for (const command of EDITOR_COMMANDS) {
    app.commands.register({
      id: command.id,
      title: command.title,
      isAvailable: () => isCommandAvailable(command),
      run: () => runEditorCommand(command),
    });
  }
}
