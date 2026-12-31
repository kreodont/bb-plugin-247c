import { knowledgePathSchema } from "./knowledge-search.js";
import { composerDefaultsSchema } from "./local-settings.js";
import { calendarCommandSchema } from "./calendar-script.js";
import { DAY_TIME_ZONE } from "./day-contracts.js";
import { z } from "zod";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { parseSourceConfig } from "./source-config.js";
import { parseDraftConfig } from "./draft-checks/contracts.js";
import { jsonHighlightsSetting } from "./file-editor/lib/highlight-rules.js";

export const timeZoneSchema = z.string().min(1).max(100).refine(value => {
  try { new Intl.DateTimeFormat("en", { timeZone: value }).format(); return true; } catch { return false; }
}, "Enter a valid IANA time zone.");
export const excludedReviewModelsSchema = z.array(z.object({ providerId: z.string().min(1).max(200), model: z.string().min(1).max(200) }).strict()).max(100);
export function parseExcludedReviewModels(value = "[]") { return excludedReviewModelsSchema.parse(JSON.parse(value)); }
export const settingDescriptors = {
    jsonHighlights: { type: "string", label: "JSON highlights", description: "Local rules for shading JSON entries by file name and field value. Use an array of rules or leave blank to disable. Never include credentials.", default: "", experimental_multiline: true, experimental_schema: jsonHighlightsSetting },
    draftChecks: { type: "string", label: "Work chat draft checks", description: "Optional JSON with skill, providerId and model. Send reply drafts, the BB user skill and selected references to a hidden reviewer for feedback and automatic revisions. Leave blank to disable.", default: "",
      experimental_schema: z.string().max(4096).refine(value => { try { parseDraftConfig(value); return true; } catch { return false; } }, "Check the draft review settings.") },
    patchLinksInWindow: { type: "boolean", label: "Open diff links in a separate window", description: "On a local Mac, open patch reports from thread storage in a separate, read-only window. Turn this off to use the BB side panel.", default: true },
    automaticProcessing: { type: "boolean", label: "Automatic task work", description: "Accept new source proposals and review results except reported time. Start work chats with the configured account; external writes still require your approval. Enabling does not process the existing backlog.", default: false },
    automaticMaximumWorkers: { type: "number", label: "Automatic work: concurrent chats", default: 2, experimental_schema: z.number().int().min(1).max(5) },
    relatedNotes: { type: "boolean", label: "Give work chats related saved notes", description: "Attach up to three accepted notes that share key words with the task, including notes from other tasks. They reach the AI account that runs the chat. Turn this off to keep notes out of chats unless an agent searches for them.", default: true },
    monthlyWaitingChecks: { type: "boolean", label: "Check tasks after a month in Waiting", description: "Reopen the task and ask a worker to check what is still missing at 09:00 in the planning time zone. Custom dates take priority. Already overdue tasks start at the next 09:00.", default: false },
    slackLinksInBrowser: { type: "boolean", label: "Open Slack sources in the browser", description: "Open Slack message links in BB chats and source buttons through the web route, avoiding the desktop-app launch page. Saved locally; original messages and source URLs are preserved.", default: false },
    sidebarPluginLinks: { type: "boolean", label: "Show plugin links above chats", description: "Restore text links for visible plugin panels above the chat list in BB's icon-rail layout, including 247C counts and reported time. Saved in the local settings patch.", default: false },
    sourceUpdaterProjectId: { type: "string", label: "Source updater project", description: "Project containing the existing script automation to monitor for missed runs, failures and pauses. Monitoring never starts a model or changes the schedule.", default: "", experimental_schema: z.string().trim().max(200) },
    sourceUpdaterAutomationId: { type: "string", label: "Source updater automation", description: "Existing BB automation ID. Configure both updater IDs to enable persistent health warnings and an app-wide notification.", default: "", experimental_schema: z.string().trim().max(200) },
    sourceUpdaterStatusFile: { type: "string", label: "Source updater status file", description: "Optional absolute path to a script-written status snapshot. Includes manual analysis recovery in updater health without rerunning source collection.", default: "", experimental_schema: z.string().trim().max(4096) },
    knowledgeDirectory: { type: "string", label: "Knowledge export folder", description: "Empty dedicated local folder for generated OpenKnowledge snapshots of accepted notes and imported documents. Leave blank to disable. Keep outside the plugin checkout.", default: "", experimental_schema: knowledgePathSchema },
    openKnowledgeExecutable: { type: "string", label: "OpenKnowledge executable", description: "Absolute path to the local okn binary. Enables ranked excerpts in c247_knowledge when an export folder is configured. Search uses no model and suppresses telemetry; failures fall back to SQLite.", default: "", experimental_schema: knowledgePathSchema },
    localSettingsPatch: { type: "string", label: "Local settings patch", description: "Absolute path to a private JSON settings patch, applied whenever 247C loads, including after updates. Keep it outside the plugin checkout. Leave blank to use the automatically maintained patch next to the database.", default: "", experimental_schema: z.string().trim().max(4096) },
    composerDefaults: { type: "string", label: "Conversation account and model", description: "Optional JSON with providerId and model for new work, review discussions and source checks. Leave {} to use the native composer defaults and previous conversation selection.", default: "{}", experimental_schema: z.string().max(1000).refine(value => { try { composerDefaultsSchema.parse(JSON.parse(value)); return true; } catch { return false; } }, "Use a JSON object with both providerId and model, or {}.") },
    calendarReaderCommand: { type: "string", label: "Calendar reader command", description: "Optional JSON argument array for a local calendar reader. It receives dates and known meetings on stdin and returns normalized calendar events. Leave [] to use the connected Google Calendar.", default: "[]", experimental_schema: z.string().max(32000).refine(value => { try { calendarCommandSchema.parse(JSON.parse(value)); return true; } catch { return false; } }, "Use a JSON argument array with an absolute executable path.") },
    sourceImportRoot: { type: "string", label: "Local collector import folder", description: "Allow receipt-verified Teams, Outlook and ClickUp proposal bundles from this local folder. Leave blank to disable.", default: "", experimental_schema: z.string().trim().max(4096) },
    dayPlannerProjectId: { type: "string", label: "Day planner project", description: "BB project ID containing the existing day-planning automation.", default: "", experimental_schema: z.string().trim().max(200) },
    dayPlannerAutomationId: { type: "string", label: "Day planner automation", description: "Existing BB automation ID to run with Create day plan. Leave blank to hide the button.", default: "", experimental_schema: z.string().trim().max(200) },
    threadProjectId: { type: "string", label: "Thread project", description: "BB project ID for all new 247C conversations, reviews and source checks. Uses its default project folder. Leave blank to use the composer selection and personal review workspaces.", default: "", experimental_schema: z.string().trim().max(200) },
    scopeAgentsToProject: { type: "boolean", label: "Limit agent context to the thread project", description: "Expose 247C agent tools and their instructions only in the configured Thread project, the additional agent projects, and conversations created by 247C. Other projects keep the plugin UI and CLI. With no Thread project selected, only 247C-created conversations receive the agent tools. Applies when a provider session is next constructed.", default: false },
    agentProjectIds: { type: "string", label: "Additional agent projects", description: "Comma separated BB project IDs that also receive the 247C agent tools while Limit agent context is on. Use it for a working project that is not the Thread project. Applies when a provider session is next constructed.", default: "", experimental_schema: z.string().trim().max(600) },
    threadInstructions: { type: "string", label: "Thread instructions", description: "Additional instructions for 247C work, review and source-check sessions, and threads in the configured Thread project. Applied when BB next starts or resumes a provider session. Keep required JSON formats and exact source quotations intact.", default: "", experimental_multiline: true, experimental_schema: z.string().trim().max(1500) },
    codexReviewer: { type: "string", label: "Codex verification model", default: "gpt-6.1-terra", experimental_schema: z.string().trim().min(1).max(200) },
    claudeReviewer: { type: "string", label: "Personal Claude verification model (sessions with criteria)", default: "claude-sonnet-5-5", experimental_schema: z.string().trim().min(1).max(200) },
    maximumRepairs: { type: "number", label: "Repair attempts after verification", default: 2, experimental_schema: z.number().int().min(0).max(2) },
    sessionMinutes: { type: "number", label: "Review or verification timeout in minutes (conversations have no timeout)", default: 20, experimental_schema: z.number().int().min(1).max(60) },
    sources: { type: "string", label: "Sources: JSON account, Slack, Jira and calendar profile", default: "{}", experimental_schema: z.string().max(32000).refine(value => { try { parseSourceConfig(value); return true; } catch { return false; } }, "A valid source profile JSON is required.") },
    calendarMeetings: { type: "boolean", label: "Import work Google Calendar meetings when checking updates", default: true },
    reportMeetingsWhenPlanned: { type: "boolean", label: "Meetings: report planned time immediately", description: "Set automatic reported time to planned time when a meeting enters the plan, including upcoming meetings. Manual reported corrections always win. When disabled, wait until the meeting ends.", default: false },
    hourlyUpdates: { type: "boolean", label: "Check sources on the configured hourly schedule", default: false },
    updateWeekdaysOnly: { type: "boolean", label: "Hourly checks: weekdays only", description: "Skip Saturday and Sunday in the configured time zone. The next check resumes from the saved source checkpoints; manual checks remain available.", default: false },
    timeZone: { type: "string", label: "Planning and hourly checks: time zone", description: "IANA name, such as Europe/London. Changing it affects future date calculations; existing manual entries keep their dates.", default: DAY_TIME_ZONE, experimental_schema: timeZoneSchema },
    updateStartHour: { type: "number", label: "Hourly checks: first hour (inclusive)", default: 8, experimental_schema: z.number().int().min(0).max(23) },
    updateEndHour: { type: "number", label: "Hourly checks: last hour (inclusive)", description: "An end before the start covers an overnight window.", default: 20, experimental_schema: z.number().int().min(0).max(23) },
    workProvider: { type: "string", label: "New work conversations: preferred provider", description: "Leave blank to use the native BB selection.", default: "", experimental_schema: z.string().trim().max(200) },
    backlogProvider: { type: "string", label: "Backlog review: corporate provider", description: "Explicit corporate account for backlog reviews. No personal-account fallback. Leave blank to disable review launches.", default: "", experimental_schema: z.string().trim().max(200) },
    backlogModel: { type: "string", label: "Backlog review: model", description: "Exact model from the configured corporate provider catalog.", default: "", experimental_schema: z.string().trim().max(200) },
    backlogPreferClosure: { type: "boolean", label: "Backlog review: prefer closure", description: "Close resolved requests despite residual doubts about optional extra checks. Concrete outstanding obligations and unread sources remain explicit. Saved locally.", default: false },
    workModel: { type: "string", label: "New work conversations: preferred model", default: "", experimental_schema: z.string().trim().max(200) },
    syncProvider: { type: "string", label: "Source checks: preferred provider", description: "Used by the native composer and hourly checks. Blank lets hourly checks reuse the last successful account.", default: "", experimental_schema: z.string().trim().max(200) },
    syncModel: { type: "string", label: "Source checks: preferred model", description: "Used by the native composer and hourly checks. Blank lets hourly checks reuse the last successful model.", default: "", experimental_schema: z.string().trim().max(200) },
    syncReasoningLevel: { type: "string", label: "Hourly checks: reasoning level", description: "Override the saved reasoning level for hourly checks. Blank reuses the last successful check's selection.", default: "", experimental_schema: z.enum(["", "low", "medium", "high", "xhigh", "max", "none", "ultra", "ultracode"]) },
    excludedReviewModels: { type: "string", label: "Review models unavailable on local accounts (JSON)", description: "Array of providerId/model pairs. Model IDs are matched after normalizing aliases and context-window suffixes.", default: "[]", experimental_schema: z.string().max(32000).refine(value => { try { parseExcludedReviewModels(value); return true; } catch { return false; } }, "Enter a valid list of provider/model exclusions.") },
} as const;
export function defineSettings(bb: BbPluginApi) { return bb.settings.define(settingDescriptors); }
export type SettingsHandle = ReturnType<typeof defineSettings>;
export type LocalSettings = Awaited<ReturnType<SettingsHandle["get"]>>;

// Validate the entire patch before any setting is persisted. Never include
// rejected values in diagnostics: source configuration may contain private data.
export function validateSettings(value: unknown): Partial<LocalSettings> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid local settings patch: settings must be an object.");
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "localSettingsPatch" || !Object.hasOwn(settingDescriptors, key)) throw new Error("Invalid local settings patch: an unknown setting was found. Check the patch against the installed version.");
    const descriptor = settingDescriptors[key as keyof LocalSettings];
    if (typeof entry !== descriptor.type) throw new Error(`Invalid local settings patch: check ${key}.`);
    if ("experimental_schema" in descriptor && !descriptor.experimental_schema.safeParse(entry).success) throw new Error(`Invalid local settings patch: check ${key}.`);
    result[key] = entry;
  }
  return result;
}
