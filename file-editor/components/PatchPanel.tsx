import { Component, useMemo, useState, type ReactNode } from "react";
import { experimental_Diff as Diff } from "@get-bb/plugin-sdk/app";
import { parsePatch, type PatchFile } from "../lib/patch.js";
import { cn } from "../lib/utils.js";
import { ChangeCount, controlStyle, DiffModes, DiffNavigation, useDiffView } from "./DiffControls.js";

function label(file: PatchFile) {
  return file.oldPath ? file.oldPath + " → " + file.path : file.path;
}

class DiffBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function PatchPanel({ content, path, onRaw }: {
  content: string;
  path: string;
  onRaw: (line: number) => void;
}) {
  const review = useMemo(() => parsePatch(content, path), [content, path]);
  const layout = useDiffView();
  const { panel, width, view, wrap } = layout;
  const [selected, setSelected] = useState(0);
  const [query, setQuery] = useState("");
  const files = "files" in review ? review.files : [];
  const index = Math.min(selected, files.length - 1);
  const file = files[index];
  const wide = width >= 920 && files.length > 1;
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
            <span className="font-medium">{files.length === 1 ? "1 file changed" : files.length + " files changed"}</span>
            <ChangeCount {...review} />
            <DiffModes layout={layout} />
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
                    <button type="button" key={position} title={label(item)} onClick={() => setSelected(position)}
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
                    onChange={(event) => setSelected(Number(event.currentTarget.value))}
                    className="h-6 min-w-24 flex-1 truncate bg-transparent font-mono">
                    {files.map((item, position) => <option key={position} value={position}>{label(item)}</option>)}
                  </select>
                ) : (
                  <bdi title={label(file)} className="min-w-20 flex-1 truncate font-mono">{label(file)}</bdi>
                )}
                {files.length > 1 && (
                  <>
                    <ChangeCount {...file} />
                    <span className="text-muted-foreground tabular-nums">{index + 1} / {files.length}</span>
                    <DiffNavigation unit="file"
                      previous={index > 0 ? () => setSelected(index - 1) : null}
                      next={index < files.length - 1 ? () => setSelected(index + 1) : null} />
                  </>
                )}
              </div>
              <div key={index} className="min-h-0 min-w-0 flex-1 overflow-auto">
                {file.binary || file.tooLarge ? (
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
