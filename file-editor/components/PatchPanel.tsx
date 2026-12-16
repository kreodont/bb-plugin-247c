import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType, type ReactNode, type RefObject } from "react";
import type { experimental_Diff, experimental_SourceCode } from "@get-bb/plugin-sdk/app";
import { patchFileLink, type FileVersions, type PatchFile, type PatchPreview } from "../lib/patch.js";
import { cn } from "../lib/utils.js";
import { ChangeCount, controlStyle, DiffModes, DiffNavigation, useDiffView } from "./DiffControls.js";

function label(file: PatchFile) {
  return file.oldPath ? file.oldPath + " → " + file.path : file.path;
}

// A narrow native select clips the end. Show the name first and keep
// the directory in the menu to distinguish files with identical names.
function pickerLabel(file: PatchFile) {
  const slash = Math.max(file.path.lastIndexOf("/"), file.path.lastIndexOf("\\"));
  const name = file.path.slice(slash + 1);
  if (file.oldPath) return name + " — " + label(file);
  return slash < 0 ? name : name + " — " + file.path.slice(0, slash);
}

class DiffBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export type PatchDiffProps = ComponentProps<typeof experimental_Diff>;
export type SourceProps = ComponentProps<typeof experimental_SourceCode>;
type Side = keyof FileVersions;
export type ReviewMode = "diff" | "raw" | Side;
type LoadVersions = (file: PatchFile) => Promise<FileVersions | null>;

function FileContents({ content, path, wrap, Source }: {
  content: string; path: string; wrap: boolean; Source: ComponentType<SourceProps>;
}) {
  // The compact patch can be tiny even for a generated or minified file.
  const plain = useMemo(() => {
    if (content.length > 1_048_576) return true;
    const lines = content.split("\n", 10_002);
    return lines.length > 10_001 || lines.some(line => line.length > 16_384);
  }, [content]);
  const text = <pre className={cn("p-3 font-mono text-xs", wrap && "whitespace-pre-wrap break-all")}>{content}</pre>;
  if (plain) return text;
  return (
    <DiffBoundary fallback={text}>
      <Source content={content} path={path} overflow={wrap ? "wrap" : "scroll"} />
    </DiffBoundary>
  );
}

function useVersions(file: PatchFile | undefined, full: boolean, load?: LoadVersions) {
  const [loaded, setLoaded] = useState<{ file: PatchFile; versions: FileVersions | null }>();
  const versions = file?.versions ?? (loaded?.file === file ? loaded?.versions : undefined);
  useEffect(() => {
    if (!full || !load || !file || file.binary || versions !== undefined) return;
    let active = true;
    void load(file).catch(() => null).then(result => { if (active) setLoaded({ file, versions: result }); });
    return () => { active = false; };
  }, [file, full, load, versions]);
  return versions === undefined && (!load || file?.binary) ? null : versions;
}

export function PatchPanel({ preview, path, canCopy, onSelect, onRaw, Diff, Source, loadVersions, onCopy, actions, showRaw, onPreview, bodyRef }: {
  preview: PatchPreview;
  path: string;
  canCopy: boolean;
  onSelect: (index: number) => void;
  onRaw: (line: number) => void;
  Diff: ComponentType<PatchDiffProps>;
  Source: ComponentType<SourceProps>;
  loadVersions?: LoadVersions;
  onCopy: (link: string) => void;
  actions?: ReactNode | ((view: ReviewMode) => ReactNode);
  showRaw?: boolean;
  onPreview?: () => void;
  bodyRef?: RefObject<HTMLDivElement | null>;
}) {
  const { review, index, target } = preview;
  const layout = useDiffView();
  const { panel, width, view, wrap } = layout;
  const [query, setQuery] = useState("");
  const files = "files" in review ? review.files : [];
  const file = files[index];
  const [source, setSource] = useState<{ review: PatchPreview["review"]; target: typeof target; side: Side }>();
  const full = !showRaw && source?.review === review && source.target === target;
  const versions = useVersions(file, full, loadVersions);
  const side = file?.kind === "Deleted" ? "before" : file?.kind === "Added" ? "after" : source?.side ?? "after";
  const mode = showRaw ? "raw" : full ? side : "diff";
  const content = versions?.[side];
  const filePath = side === "before" && file?.oldPath ? file.oldPath : file?.path;
  const positions = useRef(new Map<string, { top: number; left: number }>());
  const location = index + ":" + mode;
  const link = file && patchFileLink(path, file);
  const localBody = useRef<HTMLDivElement>(null);
  const body = bodyRef ?? localBody;
  const activeRow = useRef<HTMLButtonElement>(null);
  const wide = width >= 920 && files.length > 1;
  const compact = width > 0 && width < 510;
  // BB sends a fresh target object even on a repeated click in the same tab.
  useLayoutEffect(() => {
    positions.current.clear();
    if (!target) return;
    setQuery("");
    if (body.current) {
      body.current.scrollTop = 0;
      body.current.scrollLeft = 0;
    }
  }, [target, review]);
  useLayoutEffect(() => {
    const area = body.current;
    const previous = positions.current.get(location);
    if (!area || !previous) return;
    const restore = () => {
      area.scrollTop = previous.top;
      area.scrollLeft = previous.left;
    };
    restore();
    // Both syntax renderers can install their shadow content after layout.
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [body, location, target, versions]);
  useLayoutEffect(() => {
    activeRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [wide, index, target, query]);
  const search = query.trim().toLowerCase();
  const visible = files.map((item, position) => ({ item, position }))
    .filter(({ item }) => label(item).toLowerCase().includes(search));
  const raw = (
    <button type="button" className={cn(controlStyle, "underline")} onClick={() => onRaw(file?.startLine ?? 1)}>
      Open Raw
    </button>
  );
  return (
    <div ref={panel} className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-border text-xs text-foreground">
      {"error" in review || !file ? (
        <div role="status" className="flex flex-wrap items-center justify-center gap-2 p-6 text-muted-foreground">
          {"error" in review ? review.error : "No file changes in this patch."}
          {raw}
        </div>
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
            <span className="font-medium">{files.length === 1 ? "1 file" : files.length + " files"}{!compact && " changed"}</span>
            <ChangeCount {...review} />
            <DiffModes layout={layout} raw={showRaw} fullFile={{ active: full, change: active => {
              if (showRaw) onPreview?.();
              setSource(active ? { review, target, side: full ? side : "after" } : undefined);
            } }} />
            {typeof actions === "function" ? actions(mode) : actions}
          </div>
          <div className="flex min-h-0 min-w-0 flex-1">
            {wide && (
              <nav aria-label="Changed files" className="flex w-60 shrink-0 flex-col gap-1 border-r border-border p-2">
                <input aria-label="Filter changed files" placeholder="Filter files…" spellCheck={false}
                  value={query} onChange={(e) => setQuery(e.currentTarget.value)}
                  className="h-7 w-full rounded-md border border-border bg-transparent px-2 focus-visible:ring-1 focus-visible:ring-ring" />
                <div className="min-h-0 overflow-y-auto">
                  {visible.length === 0 && <p className="p-2 text-muted-foreground">No matching files</p>}
                  {visible.map(({ item, position }) => (
                    <button type="button" key={position} title={label(item)} onClick={() => onSelect(position)}
                      ref={position === index ? activeRow : undefined}
                      aria-current={position === index ? "true" : undefined}
                      className={cn("flex w-full cursor-pointer items-center gap-2 rounded-md p-1.5 text-left hover:bg-state-hover", position === index && "bg-state-hover font-medium")}>
                      <span className={cn("font-mono", item.kind === "Added" ? "text-success" : item.kind === "Deleted" ? "text-destructive" : "text-muted-foreground")}
                        aria-label={item.kind}>{item.kind[0]}</span>
                      <bdi dir="rtl" className="min-w-0 flex-1 truncate text-left"><bdi>{item.path}</bdi></bdi>
                      <ChangeCount {...item} />
                    </button>
                  ))}
                </div>
              </nav>
            )}
            <section aria-label="File changes" className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface-recessed px-3 py-1.5">
                <span className="rounded border border-border px-1 text-muted-foreground">{file.kind}</span>
                {files.length > 1 && !wide ? (
                  <select value={index} aria-label="Changed file" title={label(file)}
                    onChange={(event) => onSelect(Number(event.currentTarget.value))}
                    className="h-6 min-w-24 flex-1 truncate bg-transparent font-mono">
                    {files.map((item, position) => <option key={position} value={position}>{pickerLabel(item)}</option>)}
                  </select>
                ) : (
                  <bdi dir="rtl" title={label(file)} className="min-w-20 flex-1 truncate text-left font-mono"><bdi>{label(file)}</bdi></bdi>
                )}
                {full && versions && (
                  <div role="group" aria-label="File version" className="flex items-center gap-0.5 rounded-md border border-border p-0.5">
                    {(["before", "after"] as const).map(value => versions[value] === undefined ? null : (
                      <button key={value} type="button" aria-pressed={side === value}
                        onClick={() => setSource({ review, target, side: value })}
                        className={cn(controlStyle, side === value && "bg-state-hover text-foreground")}>
                        {value === "before" ? "Before" : "After"}
                      </button>
                    ))}
                  </div>
                )}
                {link && (
                  <button type="button" disabled={!canCopy} aria-label="Copy file diff link"
                    title={canCopy ? "Copy Markdown link to this file's diff" : "Save the patch to copy a file link"}
                    className={cn(controlStyle, "w-6 px-0")}
                    onClick={() => onCopy(link)}>
                    <svg viewBox="0 0 24 24" fill="none" className="size-3.5" aria-hidden>
                      <path d="m9 15 6-6m-2 8-2 2a5 5 0 0 1-7-7l4-4a5 5 0 0 1 6-1m-4 10a5 5 0 0 0 6-1l4-4a5 5 0 0 0-7-7l-2 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  </button>
                )}
                {files.length > 1 && (
                  <>
                    {!(compact && full) && <ChangeCount {...file} />}
                    <span className="text-muted-foreground tabular-nums">{index + 1} / {files.length}</span>
                    <DiffNavigation unit="file"
                      previous={index > 0 ? () => onSelect(index - 1) : null}
                      next={index < files.length - 1 ? () => onSelect(index + 1) : null} />
                  </>
                )}
              </div>
              <div key={location} ref={body} className="min-h-0 min-w-0 flex-1 overflow-auto"
                onScroll={({ currentTarget }) => positions.current.set(location, { top: currentTarget.scrollTop, left: currentTarget.scrollLeft })}>
                {full ? (
                  content === undefined ? (
                    <div className="p-5 text-muted-foreground" role="status">
                      {file.binary ? "Binary files have no text preview." : versions === undefined ? "Loading full file…" :
                        "This report has no matching full file. Ask the worker to save the full context for this revision."}
                    </div>
                  ) : content === "" ? (
                    <div className="p-5 text-muted-foreground" role="status">Empty file</div>
                  ) : (
                    <FileContents content={content} path={filePath} wrap={wrap} Source={Source} />
                  )
                ) : showRaw ? (
                  <pre className={cn("p-3 font-mono text-xs", wrap && "whitespace-pre-wrap break-all")}>{file.patch}</pre>
                ) : file.binary || file.tooLarge ? (
                  <div className="flex items-center justify-center gap-2 p-5 text-muted-foreground" role="status">
                    {file.binary ? "Binary file changed." : "This file is too large to highlight."} {raw}
                  </div>
                ) : file.additions + file.deletions === 0 ? (
                  <pre className="p-3 text-xs whitespace-pre-wrap">{file.patch}</pre>
                ) : (
                  <DiffBoundary fallback={<div className="p-3">Could not render this file. {raw}</div>}>
                    <Diff patch={file.patch} path={file.path} view={view} overflow={wrap ? "wrap" : "scroll"} showLineNumbers />
                  </DiffBoundary>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
