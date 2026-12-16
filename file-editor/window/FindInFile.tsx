/// <reference lib="dom.iterable" />
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { controlStyle, DiffNavigation } from "../components/DiffControls.js";
import type { ReviewMode } from "../components/PatchPanel.js";
import type { PatchFile } from "../lib/patch.js";
import { findMatches, revealMatch } from "./search.js";

export const findStyles = `
  ::highlight(diff-match) { background-color: #ffdf79; color: #24292f }
  ::highlight(diff-current) { background-color: #ff963b; color: #17120b }
`;

function highlight(name: string, ranges: Range[]) {
  if (!ranges.length || typeof Highlight === "undefined" || !CSS.highlights) return;
  CSS.highlights.set(name, new Highlight(...ranges));
  return () => { CSS.highlights.delete(name); };
}

function selectedText(body: HTMLElement | null) {
  const selection = window.getSelection();
  // WebKit can report a collapsed selection for text inside a shadow root.
  if (!body || !selection?.anchorNode) return;
  const root = selection.anchorNode.getRootNode();
  if (!body.contains(root instanceof ShadowRoot ? root.host : selection.anchorNode)) return;
  const text = selection.toString();
  if (text.trim() && !/[\r\n]/.test(text)) return text;
}

type Props = { body: RefObject<HTMLDivElement | null>; file: PatchFile; mode: ReviewMode };

export function FindInFile({ body, file, mode }: Props) {
  const label = mode === "before" || mode === "after" ? "Find in file" : "Find in diff";
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [request, setRequest] = useState(0);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ReturnType<typeof findMatches>>();
  const [index, setIndex] = useState(0);
  const open = request !== 0;
  const matches = open && query ? results : undefined;
  const count = matches?.count ?? 0;
  const show = useCallback(() => {
    const selection = selectedText(body.current);
    if (selection) setQuery(selection);
    setRequest(value => value + 1);
  }, [body]);
  const close = useCallback(() => {
    setRequest(0);
    button.current?.focus({ preventScroll: true });
  }, []);
  const move = (step: number) => {
    if (count === 1 && body.current) revealMatch(body.current, matches!.at(0)[0]);
    else if (count) setIndex(value => (value + step + count) % count);
    input.current?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [request]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.shiftKey) return;
      if (event.metaKey && (event.code === "KeyF" || event.key.toLowerCase() === "f")) {
        event.preventDefault();
        show();
      } else if (open && !event.metaKey && event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("find-in-diff", show);
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("find-in-diff", show);
      window.removeEventListener("keydown", keydown);
    };
  }, [open, show, close]);

  useEffect(() => {
    const area = body.current;
    setIndex(0);
    if (!area || !open || !query) {
      setResults(undefined);
      return;
    }
    const refresh = () => setResults(findMatches(area, query));
    // Syntax highlighting and switching layouts replace the text nodes
    // inside the renderer's shadow root, invalidating the old ranges.
    const observer = new MutationObserver(refresh);
    const root = area.querySelector("diffs-container")?.shadowRoot;
    if (root) observer.observe(root, { subtree: true, childList: true, characterData: true });
    refresh();
    return () => observer.disconnect();
  }, [body, file, mode, open, query]);
  useLayoutEffect(() => highlight("diff-match", matches?.highlights ?? []), [matches]);
  useLayoutEffect(() => {
    const active = matches?.at(index);
    const area = body.current;
    if (!area || !active?.length) return;
    const reveal = () => revealMatch(area, active[0]);
    reveal();
    const clear = highlight("diff-current", active);
    // Wrapping Raw or resizing the window can move an existing match
    // without replacing any text nodes.
    const layout = new ResizeObserver(reveal);
    layout.observe(area);
    const pre = area.querySelector("pre");
    if (pre) layout.observe(pre);
    return () => { layout.disconnect(); clear?.(); };
  }, [body, matches, index]);

  return <>
    <button ref={button} type="button" className={controlStyle} aria-label={label}
      title={label + " (⌘F)"} aria-keyshortcuts="Meta+f" aria-expanded={open} onClick={open ? close : show}>
      <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6">
        <circle cx="6.7" cy="6.7" r="4.8" />
        <path d="m10.3 10.3 4 4" strokeLinecap="round" />
      </svg>
    </button>
    {open && <div role="search" aria-label={label} className="find-bar">
      <div className="find-field">
        <input ref={input} role="searchbox" aria-label="Find in this file" placeholder="Find in this file…"
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
          value={query} onChange={event => setQuery(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          }} />
        <span role="status" aria-atomic="true">{query && (count ? index + 1 + " of " + count : "No matches")}</span>
      </div>
      <DiffNavigation unit="match" previous={count ? () => move(-1) : null} next={count ? () => move(1) : null} />
      <button type="button" className={controlStyle} onClick={close} aria-label="Close search" title="Close search (Esc)">
        <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden fill="none">
          <path d="m4 4 8 8m0-8-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
    </div>}
  </>;
}
