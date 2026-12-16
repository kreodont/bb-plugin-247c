import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { File, PatchDiff } from "@pierre/diffs/react";
import { PatchPanel, type PatchDiffProps, type SourceProps } from "../components/PatchPanel.js";
import { controlStyle } from "../components/DiffControls.js";
import type { PatchPreview } from "../lib/patch.js";
import { FindInFile, findStyles } from "./FindInFile.js";

type Report = { path: string; preview: PatchPreview };

function Source({ content, path, overflow }: SourceProps) {
  return <File file={{ name: path, contents: content }} options={{
    overflow, disableFileHeader: true, unsafeCSS: findStyles,
    themeType: "system", theme: { light: "github-light", dark: "github-dark" },
  }} />;
}

function Diff({ patch, view, overflow }: PatchDiffProps) {
  return <PatchDiff patch={patch} options={{
    diffStyle: view, overflow, disableFileHeader: true, unsafeCSS: findStyles,
    themeType: "system", theme: { light: "github-light", dark: "github-dark" },
  }} />;
}

function Review({ report }: { report: Report }) {
  const body = useRef<HTMLDivElement>(null);
  const [selection, select] = useState<{ report: Report; index: number }>();
  const [raw, setRaw] = useState<Report>();
  const [copied, setCopied] = useState<string>();
  const { preview, path } = report;
  const index = selection?.report === report ? selection.index : preview.index;
  const files = "files" in preview.review ? preview.review.files : [];
  const file = files[index];
  const showRaw = raw === report;
  const onSelect = (index: number) => select({ report, index });
  useLayoutEffect(() => {
    document.title = file.path.split(/[\\/]/).pop() + "  ·  " + path.split("/").pop() + "  ·  247C";
  }, [path, file]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(undefined), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  useEffect(() => {
    const navigate = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement ||
          event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const next = event.key === "]" ? index + 1 : event.key === "[" ? index - 1 : -1;
      if (next >= 0 && next < files.length) {
        event.preventDefault();
        onSelect(next);
      }
    };
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [index, report]);
  const copy = (text: string) => {
    // Use the current click's clipboard gesture without a native clipboard bridge.
    const textarea = document.createElement("textarea");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.value = text;
    document.body.append(textarea);
    textarea.select();
    try { setCopied(document.execCommand("copy") ? "File diff link copied" : "Could not copy link"); }
    catch { setCopied("Could not copy link"); }
    finally { textarea.remove(); }
  };
  return <>
    <style>{findStyles}</style>
    <PatchPanel preview={{ ...preview, index }} path={path} canCopy onSelect={onSelect} bodyRef={body}
      onRaw={() => setRaw(report)} onPreview={() => setRaw(undefined)}
      onCopy={copy} Diff={Diff} Source={Source} showRaw={showRaw}
      actions={mode => <>
        <button type="button" className={controlStyle} aria-pressed={showRaw}
          onClick={() => setRaw(showRaw ? undefined : report)}>{showRaw ? "Preview" : "Raw"}</button>
        <FindInFile body={body} file={file} mode={mode} />
      </>} />
    {copied && <output>{copied}</output>}
  </>;
}

const root = createRoot(document.getElementById("root")!);
// WKWebView supplies a serialized report as a data argument. Never build
// script, HTML, paths to read or navigation targets from patch contents.
Object.assign(window, {
  showPatch(json: string) {
    const report: Report = JSON.parse(json);
    flushSync(() => root.render(<Review key={report.path} report={report} />));
    return document.title;
  },
});
