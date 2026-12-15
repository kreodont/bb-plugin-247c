import { useEffect, useState } from "react";
import { useRpc, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import type { editorRpcContract } from "../contracts.js";
import type { FlatEntry } from "../lib/file-tree.js";
import { FileTreePanel } from "./FileTreePanel.js";

type Tree = {
  entries: readonly FlatEntry[];
  root: string;
  truncated: boolean;
  error: string | null;
};

export function FileBrowser({ source, path, background, onOpenFile, onClose }: {
  source: PluginFileOpenerProps["source"];
  path: string;
  background: string | null;
  onOpenFile: (path: string) => void;
  onClose: () => void;
}) {
  const rpc = useRpc<typeof editorRpcContract>();
  const [tree, setTree] = useState<Tree | null>(null);
  const anchor = source.kind === "host" ? path : undefined;
  useEffect(() => {
    let cancelled = false;
    setTree(null);
    void rpc.call("editorTree", { source, ...(anchor ? { path: anchor } : {}) })
      .then(result => { if (!cancelled) setTree({ ...result, error: null }); })
      .catch((error: unknown) => {
        if (!cancelled) setTree({
          entries: [], root: "", truncated: false,
          error: error instanceof Error ? error.message : "Could not list files",
        });
      });
    return () => { cancelled = true; };
  }, [rpc, source, anchor]);

  const root = tree?.root ?? "";
  const separator = root.includes("\\") ? "\\" : "/";
  const parent = root.endsWith(separator) ? root : root + separator;
  return (
    <FileTreePanel
      activePath={anchor ? path.slice(parent.length) : path}
      background={background}
      entries={tree?.entries ?? []}
      error={tree?.error ?? null}
      isLoading={!tree}
      root={root}
      onClose={onClose}
      onOpenFile={entry => onOpenFile(anchor ? parent + entry.replace(/\//g, separator) : entry)}
      truncated={tree?.truncated ?? false}
    />
  );
}
