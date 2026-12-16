import type { PatchReport } from "./contracts.js";
import { patchReferences, type PatchTarget } from "./lib/patch-references.js";

const assistant = '[data-message-column="assistant"]';
const skip = 'pre, a, button, [role="link"], [contenteditable], [data-message-action-metadata]';
const embedded = "[data-c247-patch-chat]";

function href(target: PatchTarget) {
  const path = target.path.replaceAll("\\", "/").split("/").map(encodeURIComponent).join("/");
  return "file://" + (path.startsWith("/") ? "" : "/") + path + "#L" + target.line;
}

// Keep BB's React-owned <code> in place. Only wrap its single text node,
// and restore that very node when the message or plugin goes away.
export function observePatchMentions(
  root: Element, paneId: string | null, reports: PatchReport[],
  activate: (matches: PatchTarget[], trigger: HTMLElement) => void,
) {
  const match = patchReferences(reports);
  const links = new Map<Element, { link: HTMLElement; matches: PatchTarget[] }>();
  const pending = new Set<Element>();
  const owns = (message: Element) => {
    if (!root.contains(message)) return false;
    const chat = message.closest(embedded);
    if (chat) return chat === root;
    if (root.matches(embedded) || !message.closest("[data-thread-window]")) return false;
    return paneId === null || message.closest("[data-split-pane-id]")?.getAttribute("data-split-pane-id") === paneId;
  };
  const remove = (code: Element) => {
    const current = links.get(code);
    if (current?.link.parentNode === code) current.link.replaceWith(...Array.from(current.link.childNodes));
    links.delete(code);
  };
  function scan(message: Element) {
    if (!owns(message)) return;
    let context: string | undefined;
    for (const code of Array.from(message.querySelectorAll("code"))) {
      if (code.closest(skip) || code.closest(assistant) !== message) continue;
      const current = links.get(code);
      const child = code.firstChild;
      if (!child || code.childNodes.length !== 1 || (child !== current?.link && child.nodeType !== Node.TEXT_NODE)) continue;
      const label = child.textContent ?? "";
      const matches = match(label, () => [
        code.closest("h1,h2,h3,h4,h5,h6,li,p,tr")?.textContent ?? "",
        context ??= message.textContent ?? "",
      ]);
      if (current?.link === child && current.matches.length === matches.length &&
          matches.every((target, i) => target === current.matches[i])) continue;
      remove(code);
      if (!matches.length) continue;
      const first = matches[0];
      const link = document.createElement(matches.length === 1 ? "a" : "button");
      if (link instanceof HTMLAnchorElement) {
        link.href = href(first);
        link.title = "Open diff · " + first.relativePath + " · line " + first.line;
      } else {
        link.type = "button";
        link.setAttribute("aria-haspopup", "dialog");
        link.title = "Choose a diff for " + label;
      }
      link.dataset.c247PatchLink = "";
      link.style.cssText = "font:inherit;color:light-dark(#0759b9,#85bdff);text-decoration:underline;text-underline-offset:2px;cursor:pointer";
      link.addEventListener("click", event => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (owns(message)) activate(matches, link);
      });
      link.append(code.firstChild!);
      code.append(link);
      links.set(code, { link, matches });
    }
  }

  // BB streams Markdown and recycles off-screen rows. Limit rescans to
  // affected assistant messages, including edits to a nearby revision label.
  let frame: number | undefined;
  const flush = () => {
    frame = undefined;
    for (const [code, { link }] of links) {
      const message = code.closest(assistant);
      if (!message || !owns(message) || link.parentElement !== code || code.closest(skip)) remove(code);
    }
    for (const message of pending) scan(message);
    pending.clear();
  };
  const observer = new MutationObserver(records => {
    let removed = false;
    for (const record of records) {
      const element = record.target instanceof Element ? record.target : record.target.parentElement;
      const message = element?.closest(assistant);
      if (message) pending.add(message);
      else {
        for (const node of Array.from(record.addedNodes)) if (node instanceof Element) {
          if (node.matches(assistant)) pending.add(node);
          node.querySelectorAll(assistant).forEach(item => pending.add(item));
        }
      }
      removed ||= record.removedNodes.length > 0;
    }
    if (frame === undefined && (pending.size || (removed && links.size))) frame = requestAnimationFrame(flush);
  });
  root.querySelectorAll(assistant).forEach(scan);
  observer.observe(root, { subtree: true, childList: true, characterData: true });
  return () => {
    observer.disconnect();
    if (frame !== undefined) cancelAnimationFrame(frame);
    for (const code of links.keys()) remove(code);
  };
}
