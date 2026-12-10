import { afterEach, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { fixture } from "./test-support.js";
import { sessionSchema, type Extraction } from "./contracts.js";
import { DayPlanning } from "./day-planning.js";
import { validateExtraction } from "./conversation.js";
import { proposalParts } from "./proposal-parts.js";
import { FINISH_WITHOUT_TIME_REF, zeroReportedTime } from "./finish-mode.js";

const hosts: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => { for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); });
async function setup(before?: number) {
  const f = await fixture(); hosts.push(f);
  const task = await f.create("Review the mapping.");
  const days = new DayPlanning(f.repo);
  if (before !== undefined) days.add({ taskId: task.id, date: days.today(), reportedMinutes: before, plannedMinutes: 120, requestId: randomUUID() });
  const session = sessionSchema.parse(await f.harness.behavior.callRpc("start", { ...f.startInput(task.id, task.revision), criteria: [] }));
  const quote = "Reviewed the mapping and tested the correction.";
  await f.idle(session.workerThreadId!, quote);
  await f.harness.behavior.callRpc("finish", { sessionId: session.id, withoutTime: true });
  const current = f.repo.session(session.id), transcript = f.repo.transcript(session.id)!;
  const draft: Extraction = { rationale: "Record the completed review.", facts: [{ kind: "progress", text: quote,
    citations: [{ messageRef: transcript.messages.find(m => m.text === quote)!.ref, quote }] }],
    changes: { status: { value: "done", evidenceRefs: ["fact:0"] } }, knowledge: [],
    reportedTime: { minutes: 45, reason: "Estimated review effort.", evidenceRefs: ["fact:0"] } };
  return { f, task, days, session: current, transcript, draft };
}

it.each([undefined, 0, 50])("records zero and preserves existing reported time %s through partial approval and reload", async before => {
  const { f, task, days, session, draft } = await setup(before);
  const date = days.today(), item = days.taskItem(task.id, date);
  expect(session).toMatchObject({ finishMode: "resolve", reportedTimeMode: "zero" });
  const recorder = JSON.stringify(f.harness.inspection.sdk.callsTo("threads.spawn").at(-1)?.[0]);
  expect(recorder).toContain("FINISH WITHOUT TIME");
  expect(recorder).toContain(FINISH_WITHOUT_TIME_REF);
  await f.idle(session.reviewerThreadId!, draft);
  let current = f.repo.session(session.id);
  expect(current).toMatchObject({ status: "awaiting_approval", extraction: { reportedTime: zeroReportedTime() } });
  expect(proposalParts({}, current.extraction!)).not.toContain("reportedTime");
  const split = f.repo.reviewParts({ kind: "proposal", id: current.proposalId!, revision: task.revision, decision: "accept", parts: ["fact:0"], requestId: randomUUID() });
  expect(split.remainingId).toBeTruthy();
  expect(f.repo.detail(task.id).sessionUpdates.find(u => u.proposalId === split.remainingId)!.extraction.reportedTime).toEqual(zeroReportedTime());
  await f.reload();
  await f.harness.behavior.callRpc("accept", { proposalId: split.remainingId!, revision: f.repo.kernel.getTask(task.id).revision });
  current = f.repo.session(session.id);
  expect(current.reportedTimeMode).toBe("zero");
  expect(f.repo.kernel.getTask(task.id).status).toBe("done");
  expect(new DayPlanning(f.repo).taskItem(task.id, date)).toEqual(item);
  expect(f.repo.db.prepare("SELECT count(*) AS count FROM day_item_events WHERE action='session_reported'").get()).toEqual({ count: 0 });
});

it.each([null, undefined, { minutes: 90 }, { minutes: -1 }, { minutes: "not a duration" }])("enforces zero even for missing or incorrect recorder time: %j", async reportedTime => {
  const { f, task, session, transcript, draft } = await setup();
  const extraction = validateExtraction({ ...draft, reportedTime, reportedTimeOmission: { invalid: "ignored for this explicit choice" } }, transcript, session.reportedTimeContext, task.status, session.finishMode, [], session.reportedTimeMode);
  expect(extraction.reportedTime).toEqual(zeroReportedTime());
  expect(extraction.reportedTimeOmission).toBeNull();
  expect(extraction.facts).toEqual(draft.facts);
  expect(f.repo.kernel.getTask(task.id)).toEqual(task);
});

it("keeps zero when manual time changes during review and never replaces that correction", async () => {
  const { f, task, days, session, draft } = await setup(50);
  const item = days.taskItem(task.id, days.today())!;
  days.edit({ id: item.id, revision: item.revision, reportedMinutes: 80, requestId: randomUUID() });
  const corrected = days.get(item.id);
  await f.idle(session.reviewerThreadId!, draft);
  const current = f.repo.session(session.id);
  expect(f.repo.detail(task.id).sessionUpdates[0].extraction.reportedTime).toEqual(zeroReportedTime());
  await f.harness.behavior.callRpc("accept", { proposalId: current.proposalId!, revision: task.revision });
  expect(days.get(item.id)).toEqual(corrected);
});

it("preserves the zero choice through recorder retry and a linked review discussion", async () => {
  const { f, task, session, draft } = await setup();
  f.repo.saveSession({ ...session, status: "blocked", error: "Temporary recorder failure" });
  await f.reload();
  await f.harness.behavior.callRpc("retry", { sessionId: session.id });
  let current = f.repo.session(session.id);
  expect(current.reportedTimeMode).toBe("zero");
  await f.idle(current.reviewerThreadId!, draft);
  current = f.repo.session(session.id);
  const discussion = sessionSchema.parse(await f.harness.behavior.callRpc("start", { ...f.startInput(task.id, task.revision), criteria: [], continueSessionId: session.id }));
  expect(discussion.reportedTimeMode).toBe("zero");
  await f.idle(discussion.workerThreadId!, "The recorded result is correct.");
  await f.harness.behavior.callRpc("finish", { sessionId: discussion.id });
  const reviewing = f.repo.session(discussion.id), transcript = f.repo.transcript(discussion.id)!;
  const ref = transcript.messages.find(m => m.text === draft.facts[0].text)!.ref;
  await f.idle(reviewing.reviewerThreadId!, { ...draft, facts: [{ ...draft.facts[0], citations: [{ messageRef: ref, quote: draft.facts[0].text }] }] });
  expect(f.repo.session(discussion.id)).toMatchObject({ status: "awaiting_approval", reportedTimeMode: "zero", extraction: { reportedTime: zeroReportedTime() } });
});

it("marks excluded sessions for daily estimation without changing measured runtime", async () => {
  const { f, task, days, session } = await setup();
  days.reconcileActual([{ taskId: task.id, date: days.today(), minutes: 12 }]);
  const context = days.estimateCandidates().items.find(item => item.taskId === task.id)!.workContext;
  expect(context.timeExcludedSessions).toContainEqual({ id: session.id, threadId: session.workerThreadId, reportedMinutes: 0 });
  expect(days.taskItem(task.id, days.today())!.actualMinutes).toBe(12);
});

it("does not let the no-time decision support task changes or authorize an ordinary review", async () => {
  const { task, session, transcript, draft } = await setup();
  expect(() => validateExtraction({ ...draft, reportedTime: zeroReportedTime() }, transcript)).toThrow(/missing conversation fact/);
  expect(() => validateExtraction({ ...draft, changes: { status: { value: "done", evidenceRefs: [FINISH_WITHOUT_TIME_REF] } } }, transcript, session.reportedTimeContext, task.status, session.finishMode, [], "zero")).toThrow(/never task changes/);
});
