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
  expect(() => validateExtraction(omitted, transcript, undefined, undefined, undefined, [historical])).toThrow(/Historical context/);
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
  expect(() => validateExtraction({ ...draft, facts: [base.facts[0]], reportedTimeOmission: { ...draft.reportedTimeOmission!, evidenceRefs: ["fact:0"] } }, input)).toThrow(/user's own instruction/);
  input.messages[2] = { ...input.messages[2], source: { threadId: "old", messageRef: "original" } };
  expect(() => validateExtraction(draft, input)).toThrow(/earlier conversation/);
});

it("preserves explicitly standing restrictions without treating every old instruction as temporary", () => {
  const fact = { ...historical, text: "Never report time for this task in any session." };
  const draft: Extraction = { ...base, reportedTimeOmission: { reasonCode: "user_instruction", reason: "The accepted instruction explicitly applies to every session on this task.", evidenceRefs: [fact.id], instructionScope: "standing" } };
  expect(validateExtraction(draft, transcript, undefined, undefined, undefined, [fact]).reportedTime).toBeNull();
  expect(instructionScopeGuide).toContain("Keep explicit standing restrictions until revoked");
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
