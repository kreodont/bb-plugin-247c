import { afterEach, expect, it } from "vitest";
import { validateExtraction } from "./conversation.js";
import { instructionScopeGuide, reportedTimeReviewWarning, spentTimeSignals } from "./reported-time-review.js";
import { extractionSchema, sessionSchema, type Dossier, type Extraction, type Transcript } from "./contracts.js";
import { fixture } from "./test-support.js";
import { DayPlanning } from "./day-planning.js";
import { pickExtraction } from "./proposal-parts.js";

const quote = "| Time already taken | 0.5h | Script inventory |";
const transcript: Transcript = { threadId: "current", capturedAt: "2026-11-23T12:00:00Z", warnings: [], messages: [
  { ref: "estimate", role: "assistant", text: quote, sequence: 1, createdAt: "2026-11-23T11:00:00Z" },
  { ref: "approval", role: "user", text: "The estimate looks fine.", sequence: 2, createdAt: "2026-11-23T11:01:00Z" },
] };
const base: Extraction = { rationale: "Estimate prepared.", changes: null, knowledge: [], reportedTime: null,
  facts: [{ kind: "progress", text: "The assistant prepared the estimate.", citations: [{ messageRef: "estimate", quote }] }] };
const historical: Dossier["facts"][number] = { id: "old-opt-out", taskId: "task", kind: "user_instruction",
  text: "Пока время не логируем", source: "approved-conversation:old", sourceRef: "bb-thread:old#message:1", occurredAt: "2026-11-19T08:00:00Z", createdAt: "2026-11-19T08:01:00Z" };

it("rejects the real failure: agreed spent time silently omitted because of an older instruction", () => {
  expect(() => validateExtraction(base, transcript)).toThrow(/no reported-time proposal or omission explanation/);
  const omitted: Extraction = { ...base, reportedTimeOmission: { reasonCode: "user_instruction", reason: "Do not log time yet.", evidenceRefs: [historical.id], instructionScope: "current_session" } };
  expect(validateExtraction(omitted, transcript, undefined, undefined, undefined, [historical]).reportedTimeOmission?.reasonCode).toBe("scope_unclear");
});

it("does not turn table hours or approval into automatic reported time", () => {
  const draft: Extraction = { ...base, reportedTimeOmission: { reasonCode: "scope_unclear", reason: "The old opt-out covered waiting for access; its applicability to today's estimate needs clarification.", evidenceRefs: [historical.id, "fact:0"] } };
  expect(validateExtraction(draft, transcript, undefined, undefined, undefined, [historical]).reportedTime).toBeNull();
  expect(reportedTimeReviewWarning(draft)).toContain("Reported time needs clarification");
});

it("accepts a supported time proposal, but rejects a contradictory omission", () => {
  const reportedTime = { minutes: 30, reason: "Estimated inventory and scoping work today.", evidenceRefs: ["fact:0"] };
  expect(validateExtraction({ ...base, reportedTime }, transcript).reportedTime?.minutes).toBe(30);
  expect(() => validateExtraction({ ...base, reportedTime, reportedTimeOmission: { reasonCode: "other_date", reason: "Yesterday.", evidenceRefs: [] } }, transcript)).toThrow(/not both/);
});

it("keeps a real current user opt-out, not an assistant's repetition", () => {
  const text = "Do not report time for this session.";
  const draft: Extraction = { ...base, facts: [...base.facts, { kind: "user_instruction", text, citations: [{ messageRef: "opt-out", quote: text }] }],
    reportedTimeOmission: { reasonCode: "user_instruction", reason: "The user excluded this session.", evidenceRefs: ["fact:1"], instructionScope: "current_session" } };
  const input: Transcript = { ...transcript, messages: [...transcript.messages, { ref: "opt-out", role: "user", text, sequence: 3 }] };
  expect(validateExtraction(draft, input).reportedTime).toBeNull();
  expect(validateExtraction({ ...draft, facts: [base.facts[0]], reportedTimeOmission: { ...draft.reportedTimeOmission!, evidenceRefs: ["fact:0"] } }, input).reportedTimeOmission?.reasonCode).toBe("scope_unclear");
  input.messages[2] = { ...input.messages[2], source: { threadId: "old", messageRef: "original" } };
  expect(validateExtraction(draft, input).reportedTimeOmission?.reasonCode).toBe("scope_unclear");
});

it("preserves explicitly standing restrictions without treating every old instruction as temporary", () => {
  const fact = { ...historical, text: "Never report time for this task in any session." };
  const draft: Extraction = { ...base, reportedTimeOmission: { reasonCode: "user_instruction", reason: "The accepted instruction explicitly applies to every session on this task.", evidenceRefs: [fact.id], instructionScope: "standing" } };
  expect(validateExtraction(draft, transcript, undefined, undefined, undefined, [fact]).reportedTime).toBeNull();
  expect(instructionScopeGuide).toContain("Keep explicit standing restrictions until revoked");
});

function mixedOptOut() {
  const text = "Do not report time for the estimate for now.";
  const reply = "I withdrew the earlier time estimate.";
  const input: Transcript = { ...transcript, messages: [...transcript.messages,
    { ref: "opt-out", role: "user", text, sequence: 3 },
    { ref: "reply", role: "assistant", text: reply, sequence: 4 }] };
  const draft: Extraction = { ...base, facts: [...base.facts,
    { kind: "user_instruction", text, citations: [{ messageRef: "opt-out", quote: text }] },
    { kind: "decision", text: "The user opted out and the assistant withdrew the estimate.",
      citations: [{ messageRef: "opt-out", quote: text }, { messageRef: "reply", quote: reply }] }],
    changes: { summary: { value: "The estimate was prepared.", evidenceRefs: ["fact:0"] } },
    reportedTimeOmission: { reasonCode: "user_instruction", reason: "The estimate phase is excluded for now.",
      instructionScope: "phase", evidenceRefs: ["fact:1", "fact:2", "fact:0"] } };
  return { input, draft };
}

it("recovers legacy mixed evidence without losing context or mutating the recorder answer", () => {
  const { input, draft } = mixedOptOut(), before = structuredClone(draft);
  const result = validateExtraction(draft, input);
  expect(result.reportedTimeOmission?.instructionEvidenceRefs).toEqual(["fact:1"]);
  expect(result.reportedTimeOmission?.evidenceRefs).toEqual(["fact:1", "fact:2", "fact:0"]);
  expect(result.facts).toEqual(draft.facts);
  expect(result.changes).toEqual(draft.changes);
  expect(result.reportedTime).toBeNull();
  expect(draft).toEqual(before);
  expect(validateExtraction(result, input)).toEqual(result);
});

it("accepts explicit instruction references with mixed context and remaps them for partial review", () => {
  const { input, draft } = mixedOptOut();
  draft.reportedTimeOmission!.instructionEvidenceRefs = ["fact:1"];
  draft.reportedTimeOmission!.evidenceRefs = ["fact:0", "fact:2"];
  const result = validateExtraction(draft, input);
  expect(result.reportedTimeOmission?.reasonCode).toBe("user_instruction");
  const selected = pickExtraction(result, [], "proposal");
  expect(selected.reportedTimeOmission?.instructionEvidenceRefs).toEqual(["review:proposal:fact:1"]);
  expect(selected.reportedTimeOmission?.evidenceRefs).toEqual(["review:proposal:fact:0", "review:proposal:fact:2"]);
});

it.each(["assistant", "mixed", "missing", "no-scope", "explicit-empty"])("keeps other results but asks for time clarification: %s", scenario => {
  const { input, draft } = mixedOptOut();
  draft.reportedTimeOmission!.instructionEvidenceRefs = scenario === "assistant" ? ["fact:0"]
    : scenario === "mixed" ? ["fact:2"] : scenario === "missing" ? ["absent"]
    : scenario === "explicit-empty" ? [] : ["fact:1"];
  if (scenario === "no-scope") delete draft.reportedTimeOmission!.instructionScope;
  const result = validateExtraction(draft, input);
  expect(result.reportedTimeOmission?.reasonCode).toBe("scope_unclear");
  expect(result.reportedTimeOmission?.instructionScope).toBeUndefined();
  expect(result.reportedTimeOmission?.instructionEvidenceRefs).toBeUndefined();
  expect(result.reportedTimeOmission?.evidenceRefs).not.toContain("absent");
  expect(result.reportedTime).toBeNull();
  expect(result.changes).toEqual(draft.changes);
  expect(result.facts).toEqual(draft.facts);
  expect(reportedTimeReviewWarning(result)).toContain("Reported time needs clarification");
});

it("does not turn an assistant-only scope interpretation into a direct user instruction", () => {
  const { input, draft } = mixedOptOut();
  draft.reportedTimeOmission!.evidenceRefs = ["fact:2"];
  expect(validateExtraction(draft, input).reportedTimeOmission?.reasonCode).toBe("scope_unclear");
});

it("still rejects fabricated quotations even when time needs clarification", () => {
  const { input, draft } = mixedOptOut();
  draft.facts[1].citations[0].quote = "Never report time on this task again.";
  expect(() => validateExtraction(draft, input)).toThrow(/quote missing/);
});

it("preserves legacy records and explains work belonging to other dates", () => {
  expect(extractionSchema.parse(base)).toEqual(base);
  const draft: Extraction = { ...base, reportedTimeOmission: { reasonCode: "other_date", reason: "The table includes last week's discovery; no unreported work is attributable to today.", evidenceRefs: ["fact:0"] } };
  expect(validateExtraction(draft, transcript)).toEqual(draft);
  expect(reportedTimeReviewWarning(draft)).toContain("last week's discovery");
  expect(() => validateExtraction({ ...draft, reportedTimeOmission: { ...draft.reportedTimeOmission!, evidenceRefs: ["missing"] } }, transcript)).toThrow(/missing fact/);
  expect(pickExtraction(draft, [], "proposal").reportedTimeOmission?.evidenceRefs).toEqual(["review:proposal:fact:0"]);
});

it("does not mistake injected context or a future development estimate for spent-time evidence", () => {
  expect(spentTimeSignals({ ...transcript, messages: [{ ...transcript.messages[0], role: "context" }] })).toEqual([]);
  const future: Transcript = { ...transcript, messages: [{ ...transcript.messages[0], text: "Development estimate: 4h." }] };
  expect(spentTimeSignals(future)).toEqual([]);
  expect(validateExtraction({ ...base, facts: [] }, future).reportedTime).toBeNull();
});

const hosts: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => { for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); });
it("saves a review with an unsupported opt-out as clarification without spawning a repair or writing time", async () => {
  const f = await fixture(); hosts.push(f);
  const task = await f.create();
  const session = sessionSchema.parse(await f.harness.behavior.callRpc("start", { ...f.startInput(task.id, task.revision), criteria: [] }));
  await f.idle(session.workerThreadId!, quote);
  await f.harness.behavior.callRpc("finish", { sessionId: session.id });
  const source = f.repo.transcript(session.id)!.messages.find(m => m.text === quote)!;
  const draft: Extraction = { ...base,
    facts: [{ ...base.facts[0], citations: [{ messageRef: source.ref, quote }] }],
    changes: { status: { value: "waiting", evidenceRefs: ["fact:0"] } },
    reportedTimeOmission: { reasonCode: "user_instruction", reason: "The assistant said not to log time.",
      instructionScope: "current_session", evidenceRefs: ["fact:0"], instructionEvidenceRefs: ["fact:0"] } };
  const reviewer = f.repo.session(session.id).reviewerThreadId!;
  await f.idle(reviewer, draft);
  const saved = f.repo.session(session.id);
  expect(saved.status).toBe("awaiting_approval");
  expect(saved.reviewerThreadId).toBe(reviewer);
  expect(saved.extractionRepair).toBeNull();
  expect(saved.extraction?.reportedTimeOmission?.reasonCode).toBe("scope_unclear");
  expect(f.repo.detail(task.id).sessionUpdates[0].warnings.some(w => w.includes("Reported time needs clarification"))).toBe(true);
  expect(new DayPlanning(f.repo).taskItem(task.id, saved.reportedTimeContext!.date)?.reportedMinutes ?? null).toBeNull();
});

it("repairs a silent omission, saves its visible reason and never writes minutes", async () => {
  const f = await fixture(); hosts.push(f);
  const task = await f.create();
  const session = sessionSchema.parse(await f.harness.behavior.callRpc("start", { ...f.startInput(task.id, task.revision), criteria: [] }));
  await f.idle(session.workerThreadId!, quote);
  await f.harness.behavior.callRpc("finish", { sessionId: session.id });
  const source = f.repo.transcript(session.id)!.messages.find(m => m.text === quote)!;
  const draft: Extraction = { ...base, facts: [{ ...base.facts[0], citations: [{ messageRef: source.ref, quote }] }], changes: { status: { value: "waiting", evidenceRefs: ["fact:0"] } } };
  await f.idle(f.repo.session(session.id).reviewerThreadId!, draft);
  expect(f.repo.session(session.id).extractionRepair?.feedback).toContain("omission explanation");
  await f.harness.behavior.emitThreadEvent("thread.idle", { thread: f.threads.get(session.workerThreadId!)!, lastAssistantText: null });
  expect(f.repo.session(session.id).status).toBe("reviewing");
  draft.reportedTimeOmission = { reasonCode: "insufficient_evidence", reason: "The table does not establish which day's work these hours cover.", evidenceRefs: ["fact:0"] };
  await f.idle(f.repo.session(session.id).reviewerThreadId!, draft);
  expect(f.repo.session(session.id).status).toBe("awaiting_approval");
  const saved = f.repo.detail(task.id).sessionUpdates[0];
  expect(saved.warnings).toContain(reportedTimeReviewWarning(draft));
  expect(new DayPlanning(f.repo).taskItem(task.id, f.repo.session(session.id).reportedTimeContext!.date)?.reportedMinutes ?? null).toBeNull();
});
