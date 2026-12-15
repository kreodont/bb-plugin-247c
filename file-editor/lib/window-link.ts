import { isPatchPath } from "./patch.js";

export type WindowLink = { threadId: string; path: string; line: number | null };

// Only BB thread artifacts have an unambiguous owner in an app-wide hook.
// Check the resolved root again on the server before reading any bytes.
export function storagePatch(path: string, line: number | null): WindowLink | null {
  if (!path.startsWith("/") || !isPatchPath(path) || /[\x00-\x1f\\]/.test(path)) return null;
  if (path.split("/").some(part => part === "." || part === "..")) return null;
  if (line !== null && (!Number.isSafeInteger(line) || line < 1 || line > 100_000)) return null;
  const match = /\/thread-storage\/(thr_[a-zA-Z0-9_-]+)\/.+$/.exec(path);
  return match ? { threadId: match[1], path, line } : null;
}

// BB renders absolute Markdown file links with a file URL and an optional
// one-based #L fragment. Leave ranges, app links and downloads to BB.
export function windowLink(href: string): WindowLink | null {
  const match = /^file:\/\/(\/[^?#]+?)(?:#L([1-9]\d*))?$/.exec(href);
  if (!match || match[1].startsWith("//") || /%2f/i.test(match[1])) return null;
  try {
    return storagePatch(decodeURIComponent(match[1]), match[2] ? Number(match[2]) : null);
  } catch {
    return null;
  }
}

export function localMac(platform: string, hostname: string) {
  return platform.startsWith("Mac") && ["127.0.0.1", "localhost", "[::1]"].includes(hostname);
}
