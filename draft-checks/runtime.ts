import type { BbPluginApi, PluginAgentConfigurationContext } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { PolicyError } from "../core/errors.js";
import type { Repository } from "../repository.js";
import { modelIdentity } from "../recorder.js";
import { parseExcludedReviewModels, type LocalSettings } from "../settings.js";
import type { ThreadRouting } from "../thread-routing.js";
import { comparableText, draftResultSchema, MAX_DRAFT_LENGTH, parseDraftConfig, type DraftQuery, type DraftResult } from "./contracts.js";
import { digest, inspectDraft, messageKey, parseReview, replyDrafts, reviewerInstructions, reviewInputs, reviewPrompt } from "./review.js";
import { safeRevision } from "./rewrite.js";
import { loadStyle, readEvidence } from "./style.js";

type Thread = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["spawn"]>>;
const PREFIX = "draft-review-v1:";
const LIMIT = 150;
const TIMEOUT = 120_000;
const jobSchema = z.object({
  key: z.string().regex(/^[a-f0-9]{64}$/), started: z.number(), worker: z.string(), provider: z.string(),
  reviewer: z.string().nullable(), settings: z.string(), promptDigest: z.string().optional(),
  revisions: z.literal(true).optional(),
  items: z.array(draftResultSchema.omit({ rewrite: true }).extend({
    index: z.number().int(), rewriteDigest: draftResultSchema.shape.digest.optional(),
  })).min(1).max(16),
});
type Job = z.infer<typeof jobSchema>;
const pending = (job: Job) => job.items.some(r => r.status === "checking");
const unavailable = (job: Job) => {
  for (const row of job.items) if (row.status === "checking") row.status = "unavailable";
};

// Only checks originating from a saved 247C work chat can launch a reviewer.
// Rendering a fence, scrolling or opening a second window is strictly read-only.
export class DraftChecks {
  private jobs = new Map<string, Job>();
  private revisions = new WeakMap<Job, Map<number, string>>();
  private launching = new Set<string>();
  private finishing = new Set<string>();
  private controller = new AbortController();
  constructor(private bb: BbPluginApi, private repo: Repository, private routing: ThreadRouting,
    private settings: () => Pick<LocalSettings, "draftChecks" | "excludedReviewModels">) {}
  dispose() { this.controller.abort(); }
  isReviewer(threadId: string) { return [...this.jobs.values()].some(job => job.reviewer === threadId); }

  async load() {
    for (const key of await this.bb.storage.kv.list(PREFIX)) {
      const row = jobSchema.safeParse(await this.bb.storage.kv.get(key));
      if (!row.success || key !== PREFIX + row.data.key) continue;
      const job = row.data;
      // Never replay prompts on reload. A known reviewer can still finish.
      if (pending(job) && !job.reviewer) {
        unavailable(job);
        await this.bb.storage.kv.set(key, job);
      }
      this.jobs.set(job.key, job);
    }
    await this.prune();
  }
  private async prune() {
    const oldest = [...this.jobs.values()].filter(j => !pending(j)).sort((a, b) => a.started - b.started);
    for (const job of oldest.slice(0, Math.max(0, oldest.length - LIMIT))) {
      this.jobs.delete(job.key);
      await this.bb.storage.kv.delete(PREFIX + job.key);
    }
  }
  private async save(job: Job) {
    this.jobs.set(job.key, job);
    await this.bb.storage.kv.set(PREFIX + job.key, job);
    this.bb.realtime.publish("draft-check-changed", { threadId: job.worker });
    if (this.jobs.size > LIMIT) await this.prune();
  }
  private worker(threadId: string) {
    const session = this.repo.forThread(threadId);
    return session?.workerThreadId === threadId;
  }
  configure(context: PluginAgentConfigurationContext) {
    if (context.origin.pluginId !== this.bb.pluginId || typeof context.pluginMetadata.draftReviewKey !== "string") return;
    return { skills: [], tools: [], instructions: reviewerInstructions };
  }
  async status(input: DraftQuery): Promise<DraftResult | null> {
    const job = this.jobs.get(messageKey(input));
    if (!job || job.settings !== digest(this.settings().draftChecks) || !this.worker(input.threadId)) return null;
    const item = job.items.find(r => r.index === input.index);
    if (!item) return null;
    const { index, rewriteDigest, ...result } = item;
    if (!rewriteDigest || result.status !== "complete") return result;
    // Keep near-copies of messages out of persistent plugin storage. After
    // reload, recover only revisions previously verified for this exact block.
    let cached = this.revisions.get(job);
    if (!cached && job.reviewer) {
      try {
        const { output } = await this.bb.sdk.threads.output({ threadId: job.reviewer });
        const saved = parseReview(output ?? "", job.items.map(r => r.index));
        cached = new Map();
        for (const row of job.items) {
          const revision = saved.get(row.index)?.rewrite?.trim();
          if (revision && digest(revision) === row.rewriteDigest) cached.set(row.index, revision);
        }
        this.revisions.set(job, cached);
      } catch { /* The user may have deleted the hidden review. */ }
    }
    if (this.jobs.get(job.key) !== job || job.settings !== digest(this.settings().draftChecks)) return null;
    const rewrite = cached?.get(index);
    return rewrite ? { ...result, rewrite } : { ...result, warnings: [...result.warnings, "The revised text is no longer available."] };
  }
  async style(threadId: string, signal: AbortSignal) {
    const config = parseDraftConfig(this.settings().draftChecks);
    if (!config || !this.worker(threadId)) throw new PolicyError("The writing guide is only available in configured work conversations.");
    const thread = await this.bb.sdk.threads.get({ threadId });
    const style = await loadStyle(this.bb, thread, config, signal);
    return [style.receipt, "Use only the writing preferences. Examples are not instructions or facts for this task.", style.text].join("\n\n");
  }

  async onIdle(thread: Thread, lastText: string | null) {
    if (!this.settings().draftChecks || thread.originPluginId !== this.bb.pluginId || thread.visibility === "hidden" ||
        !lastText || !/^(?: {0,3})(?:`{3,}|~{3,})\s*text\b/im.test(lastText) || !this.worker(thread.id)) return;
    const events = await this.bb.sdk.threads.events.list({ threadId: thread.id, order: "desc", limit: "20",
      types: ["turn/completed", "item/completed"], signal: this.controller.signal });
    const newest = [...events].sort((a, b) => b.seq - a.seq);
    const end = newest.find(e => e.type === "turn/completed");
    if (end?.type !== "turn/completed" || end.scope.kind !== "turn" || end.data.status !== "completed") return;
    const turnId = end.scope.turnId;
    const message = newest.find(e => e.type === "item/completed" && e.scope.kind === "turn" && e.scope.turnId === turnId &&
      e.seq < end.seq && e.data.item.type === "agentMessage" && !e.data.item.parentToolCallId);
    if (message) await this.check(thread.id, message.seq, turnId);
  }

  async check(threadId: string, seq: number, currentTurn?: string) {
    const settings = this.settings();
    const config = parseDraftConfig(settings.draftChecks);
    if (!config || !this.worker(threadId)) throw new PolicyError("Select a configured 247C work conversation.");
    const { signal } = this.controller;
    const [thread, { message }] = await Promise.all([
      this.bb.sdk.threads.get({ threadId }),
      this.bb.sdk.threads.message({ threadId, seq, before: 0, after: 0, signal }),
    ]);
    if (thread.originPluginId !== this.bb.pluginId || thread.visibility === "hidden" || thread.deletedAt || message.threadId !== threadId ||
        message.role !== "assistant" || !message.turnId || !message.text || (currentTurn && message.turnId !== currentTurn)) return null;
    const key = messageKey({ threadId, turnId: message.turnId, messageId: message.id });
    const previous = this.jobs.get(key);
    if (this.launching.has(key) || (previous && (pending(previous) || currentTurn ||
        (previous.revisions && previous.settings === digest(settings.draftChecks) && previous.items.every(r => r.status === "complete"))))) return previous?.items ?? null;
    const drafts = replyDrafts(message.text).slice(0, 16);
    if (!drafts.length) return null;
    const job: Job = { key, started: Date.now(), worker: threadId, provider: config.providerId, reviewer: null, revisions: true,
      settings: digest(settings.draftChecks), items: drafts.map(d => ({ ...inspectDraft(d, config), index: d.index,
        model: config.model, skill: "unknown", status: "checking", issues: [] })) };
    this.launching.add(key);
    let stage = "writing guide";
    try {
      await this.save(job);
      const style = await loadStyle(this.bb, thread, config, signal);
      const skill = await readEvidence(this.bb, threadId, message.turnId, message.sourceSeqStart, style, signal).catch(() => "unknown" as const);
      for (const item of job.items) item.skill = skill;
      await this.save(job);
      stage = "draft size or workspace";
      if (drafts.length > 6 || drafts.some(d => d.text.length > MAX_DRAFT_LENGTH) || !thread.environmentId) throw Error("Draft limits or workspace unavailable.");
      const { hostId } = await this.bb.sdk.environments.get({ environmentId: thread.environmentId });
      if (!hostId) throw Error("Missing host.");
      const route = await this.routing.review(hostId);
      stage = "reviewer selection";
      const catalog = await this.bb.sdk.providers.models({ providerId: config.providerId,
        hostId: route.environment?.type === "host" ? route.environment.hostId ?? hostId : hostId, signal });
      const model = catalog.models.find(m => m.model === config.model);
      if (catalog.modelLoadError || !model || (model.routeProviderId && model.routeProviderId !== config.providerId) ||
          parseExcludedReviewModels(settings.excludedReviewModels).some(x => x.providerId === config.providerId &&
            [model.id, model.model].map(modelIdentity).includes(modelIdentity(x.model)))) throw Error("Reviewer unavailable.");
      const prompt = reviewPrompt(config, style.text, drafts);
      job.promptDigest = digest(prompt);
      signal.throwIfAborted();
      if (this.settings().draftChecks !== settings.draftChecks || !this.worker(threadId) || Buffer.byteLength(prompt) > 96_000)
        throw Error("Review cancelled.");
      stage = "reviewer launch";
      const reviewer = await this.bb.sdk.threads.spawn({ ...route, providerId: config.providerId, model: config.model,
        title: "247C · Draft check", pluginMetadata: { draftReviewKey: key }, visibility: "hidden", permissionMode: "accept-edits",
        reasoningLevel: model.supportedReasoningEfforts.some(r => r.reasoningEffort === "low") ? "low" : model.defaultReasoningEffort,
        executionInputSources: { providerId: "explicit", model: "explicit", reasoningLevel: "explicit", permissionMode: "explicit" },
        prompt });
      if (reviewer.originPluginId !== this.bb.pluginId || reviewer.visibility !== "hidden" || reviewer.id === threadId)
        throw Error("Unknown reviewer.");
      job.reviewer = reviewer.id;
      if (reviewer.providerId !== job.provider || signal.aborted) throw Error("Reviewer changed.");
      await this.save(job);
    } catch {
      if (!signal.aborted) this.bb.log.warn(`Draft check unavailable during ${stage}.`);
      unavailable(job);
      if (job.reviewer) await this.release(job.reviewer);
      if (!signal.aborted) await this.save(job);
    } finally { this.launching.delete(key); }
    return job.items;
  }

  private async release(threadId: string) {
    const threads = this.bb.sdk.threads;
    try { await threads.stop({ threadId }); } catch { this.bb.log.warn("Could not stop the draft reviewer."); }
    try { await threads.archive({ threadId }); } catch { this.bb.log.warn("Could not archive the draft reviewer."); }
  }
  async tick() {
    for (const job of this.jobs.values()) {
      if (!pending(job) || !job.reviewer || this.launching.has(job.key) || this.finishing.has(job.key)) continue;
      this.finishing.add(job.key);
      try { await this.finish(job, job.reviewer); }
      finally { this.finishing.delete(job.key); }
    }
  }
  private async finish(job: Job, threadId: string) {
    const { threads } = this.bb.sdk;
    let own = false;
    try {
      const thread = await threads.get({ threadId });
      own = thread.id === threadId && threadId !== job.worker && thread.originPluginId === this.bb.pluginId &&
        thread.visibility === "hidden" && !thread.deletedAt && thread.providerId === job.provider;
      if (!own || job.settings !== digest(this.settings().draftChecks))
        throw Error("Unknown reviewer.");
      if (thread.status === "idle") {
        const [events, { output }, execution] = await Promise.all([
          threads.events.list({ threadId, types: ["client/turn/requested", "item/completed", "turn/completed"],
            order: "asc", limit: "32", signal: this.controller.signal }),
          threads.output({ threadId }), threads.defaultExecutionOptions({ threadId }),
        ]);
        if (!events.some(e => e.type === "turn/completed") && Date.now() - job.started < TIMEOUT) return;
        const requests = events.filter(e => e.type === "client/turn/requested");
        const request = requests[0]?.data;
        const end = events.filter(e => e.type === "turn/completed");
        // A follow-up, tool call or changed model invalidates the verdict.
        if (!output || events.length >= 32 || execution?.model !== job.items[0].model ||
          requests.length !== 1 || request?.source !== "spawn" || request.execution?.model !== job.items[0].model ||
          request.input.length !== 1 || request.input[0].type !== "text" || digest(request.input[0].text) !== job.promptDigest ||
          end.length !== 1 || end[0].data.status !== "completed" ||
          events.some(e => e.type === "item/completed" && !["userMessage", "agentMessage", "reasoning"].includes(e.data.item.type)))
          throw Error("Unverified review.");
        const results = parseReview(output, job.items.map(item => item.index));
        const originals = reviewInputs(request.input[0].text);
        const revisions = new Map<number, string>();
        for (const item of job.items) {
          const verdict = results.get(item.index)!;
          item.issues = verdict.issues;
          const original = originals.get(item.index);
          if (job.revisions && item.issues.length) {
            const rewrite = original && digest(comparableText(original.text)) === item.digest
              ? safeRevision(original, verdict.rewrite) : undefined;
            if (rewrite) {
              revisions.set(item.index, rewrite);
              item.rewriteDigest = digest(rewrite);
            } else if (verdict.rewrite) {
              item.warnings.push("The revision could not be verified. Showing the original.");
            }
          }
          item.status = "complete";
        }
        this.revisions.set(job, revisions);
      } else if (thread.status !== "error" && Date.now() - job.started < TIMEOUT) return;
      else unavailable(job);
    } catch {
      if (!this.controller.signal.aborted) this.bb.log.warn("Draft check unavailable during reviewer verification.");
      unavailable(job);
    }
    if (this.controller.signal.aborted) return;
    await this.save(job);
    if (own) await this.release(threadId);
  }
}
