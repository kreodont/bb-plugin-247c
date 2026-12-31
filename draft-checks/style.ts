import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { DraftConfig, DraftResult } from "./contracts.js";
import { digest } from "./review.js";

type Event = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["events"]["list"]>>[number];
type Workspace = { projectId: string; environmentId: string | null };
export const STYLE_TOOL = "c247_draft_style";
export const styleInstructions = "Before writing or revising a recipient-facing draft, call c247_draft_style in this turn. Apply the returned style rules and examples. Keep only the message in a fenced text block immediately below its destination line. Use a specific language for code or logs. Neither a draft nor its style check authorizes sending.";

export async function loadStyle(bb: BbPluginApi, workspace: Workspace, config: DraftConfig, signal: AbortSignal) {
  const { projectId, environmentId } = workspace;
  const { skills } = await bb.sdk.skills.list({ projectId, environmentId, signal });
  // A checkout cannot replace the account owner's selected style guide.
  const matches = skills.filter(s => s.name === config.skill && s.scope === "bb-user");
  if (matches.length !== 1) throw Error("The configured BB writing skill is unavailable.");
  const skill = matches[0];
  const parts: string[] = [];
  for (const path of ["SKILL.md", ...new Set(config.references)]) {
    const { content } = await bb.sdk.skills.getContent({ projectId, environmentId, signal, skillId: skill.id, path });
    if (!content.trim() || Buffer.byteLength(content) > 32_000) throw Error("Invalid style reference.");
    parts.push(`${path}\n${content}`);
  }
  if (config.guidance) parts.push("Current writing preferences\n" + config.guidance);
  const text = parts.join("\n\n");
  if (Buffer.byteLength(text) > 48_000) throw Error("Writing guide too large.");
  const receipt = "247C writing guide " + digest(text);
  return { path: skill.filePath, receipt, text };
}

type Style = Awaited<ReturnType<typeof loadStyle>>;
export function isStyleRead(event: Event, turnId: string, before: number, style: Style) {
  if (event.scope.kind !== "turn" || event.scope.turnId !== turnId || event.seq >= before || event.type !== "item/completed") return false;
  const item = event.data.item;
  if (item.parentToolCallId) return false;
  if (item.type === "fileRead") return item.status === "completed" && item.path === style.path;
  return item.type === "toolCall" && item.server === "bb" && item.status === "completed" && item.tool === STYLE_TOOL &&
    typeof item.result === "string" && item.result.includes(style.receipt);
}

// A read on an earlier turn, a quoted path or a later read does not count.
// Bound event reads even when a very long turn contains no useful evidence.
export async function readEvidence(bb: BbPluginApi, threadId: string, turnId: string, before: number, style: Style, signal: AbortSignal): Promise<DraftResult["skill"]> {
  let cursor = before;
  for (let page = 0; page < 6; page++) {
    const events = await bb.sdk.threads.events.list({ threadId, beforeSeq: String(cursor), order: "desc", limit: "50",
      types: ["turn/started", "item/completed"], signal });
    const newest = [...events].sort((a, b) => b.seq - a.seq);
    for (const event of newest) {
      if (event.threadId !== threadId || event.scope.kind !== "turn" || event.scope.turnId !== turnId || event.seq >= cursor) continue;
      if (isStyleRead(event, turnId, before, style)) return "read";
      if (event.type === "turn/started") return "missing";
    }
    const oldest = newest.at(-1)?.seq;
    if (oldest === undefined || oldest >= cursor) break;
    cursor = oldest;
  }
  return "unknown";
}
