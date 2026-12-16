import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { dirname, basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { storagePatch, type WindowLink } from "../lib/window-link.js";
import { parsePatch, patchPreview } from "../lib/patch.js";
import { attachFullFiles } from "../full-files.js";
import { monacoAssetDirectory } from "../lib/monaco-assets.js";
import { ReviewWindow, launchReview } from "./launcher.js";

type Preferences = Record<string, { value: unknown }>;

function openers(preferences: Preferences, key: string): Record<string, string> {
  const value = preferences[key]?.value;
  return value && typeof value === "object" ? Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  ) : {};
}

// Newer BB hosts expose these keys. An explicit choice of BB's built-in
// preview or a different plugin takes priority over our default.
function usesOurOpener(preferences: Preferences, name: string, pluginId: string) {
  const names = openers(preferences, "fileOpener.byFilename");
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const matches = Object.keys(names).filter(pattern => {
    const parts = pattern.split("*").map(part => part.replace(/[.*+?^$()|[\]\\]/g, "\\$&"));
    return new RegExp("^" + parts.join(".*") + "$", "i").test(name);
  });
  const selected = matches.length > 0
    ? names[matches.sort((a, b) => b.length - a.length)[0]]
    : openers(preferences, "fileOpener.byExtension")[ext];
  return !selected || selected === pluginId + "/file-editor";
}

export function createReviewOpener(
  bb: BbPluginApi,
  windows: Pick<ReviewWindow, "show" | "dispose"> = new ReviewWindow(() => {
    const assets = monacoAssetDirectory(dirname(fileURLToPath(import.meta.url)));
    return launchReview(join(assets, "..", "patch-window"));
  }),
  platform: NodeJS.Platform = process.platform,
) {
  bb.onDispose(() => windows.dispose());
  let latest = 0;
  return async ({ threadId, path, line }: WindowLink): Promise<{ opened: boolean }> => {
    const fallback = { opened: false };
    if (platform !== "darwin" || storagePatch(path, line)?.threadId !== threadId) return fallback;
    const request = ++latest;
    try {
      const [storage, config, choices] = await Promise.all([
        bb.sdk.threads.storageLocation({ threadId }),
        bb.sdk.system.config(),
        bb.sdk.system.uiPreferences.list(),
      ]);
      if (!storage.hostId || storage.hostId !== config.primaryHostId) return fallback;
      if (!usesOurOpener(choices.preferences, basename(path), bb.pluginId)) return fallback;
      const rootPath = storage.storageRootPath;
      const child = relative(rootPath, path);
      if (!child || child.startsWith("../") || child === ".." || resolve(rootPath, child) !== path) return fallback;
      const file = await bb.sdk.files.read({ hostId: storage.hostId, rootPath, path });
      if (request !== latest) return { opened: true };
      if (file.contentEncoding !== "utf8" || file.sizeBytes > 8 * 1024 * 1024 || file.content.includes("\0")) return fallback;
      const review = parsePatch(file.content, path);
      if ("error" in review || !review.files.length) return fallback;
      const target = line ?? review.files[0].startLine;
      const preview = patchPreview(review, { startLineNumber: target, endLineNumber: target });
      if (!preview) return fallback;
      await attachFullFiles(review, () => bb.sdk.files.read({ hostId: storage.hostId, rootPath, path: path + ".full" }));
      if (request !== latest) return { opened: true };
      return { opened: await windows.show({ path, preview }) };
    } catch {
      // BB's original file handler owns error reporting and raw-line links.
      return fallback;
    }
  };
}
