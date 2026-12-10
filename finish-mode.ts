import type { Session } from "./contracts.js";
import type { ProposalEvidence } from "./core/types.js";

export const FINISH_PENDING_REF = "session:finish:pending";
export const FINISH_WITHOUT_TIME_REF = "session:finish:without-time";
export const ZERO_TIME_REASON = "The user chose Finish without time for this session. Its reported-time contribution is 0 minutes; existing daily totals are preserved.";
export function zeroReportedTime() {
  return { minutes: 0, reason: ZERO_TIME_REASON, evidenceRefs: [FINISH_WITHOUT_TIME_REF] };
}
export function withoutTimeInstructions(session: Session): string {
  return session.reportedTimeMode === "zero"
    ? `FINISH WITHOUT TIME: The user explicitly chose 0 reported minutes for this session. You MUST return reportedTime=${JSON.stringify(zeroReportedTime())} and reportedTimeOmission:null, including when work was substantial or time was already reported. Do not estimate positive minutes, infer a duration, or replace this explicit zero with null. This rule overrides the general time-estimation rules below. The supplied host decision ref supports only this zero contribution; it does not support task fields or knowledge. Record useful results and resolve the task normally. Preserve existing manual time, prior session totals, planned time and measured agent runtime.`
    : "";
}
export function sessionFinishMode(session: Pick<Session, "finishMode" | "automation">) {
  return session.finishMode ?? (session.automation?.outcome === "paused" ? "pause" : undefined);
}
export function finishDecisionEvidence(session: Session): ProposalEvidence[] {
  return [
    ...(sessionFinishMode(session) === "resolve" ? [{ ref: FINISH_PENDING_REF, kind: "decision" as const, source: `session-finish:${session.id}`, sourceRef: null,
      text: "This session was ended with task resolution required: completed work is closed; otherwise the task remains pending. This action does not prove completion or that an external reply was requested." }] : []),
    ...(session.reportedTimeMode === "zero" ? [{ ref: FINISH_WITHOUT_TIME_REF, kind: "decision" as const, source: `session-finish:${session.id}`, sourceRef: null, text: ZERO_TIME_REASON }] : []),
  ];
}
export function finishModeInstructions(session: Session): string {
  const mode = sessionFinishMode(session);
  if (mode === "source") return "SOURCE RESOLUTION: An accepted source update has already resolved the task status and updated the dossier. Record this earlier work session without changing ANY dossier fields: omit changes entirely. The current dossier takes precedence over outdated plans or status in the transcript. Preserve useful historical facts and knowledge, and estimate only work actually performed in this session. Reported time still requires human confirmation. Do not ask the user to finish the session or choose a status.";
  if (mode === "pause") return "PAUSE SESSION: Close and record this work session WITHOUT deciding whether the task is done or waiting. Omit changes.status entirely; the task stays OPEN. Save useful results and estimate only work performed in this session, with reported time still awaiting human confirmation. Do not ask the user to choose a status. The already scheduled tomorrow plan is separate from this session's reported date.";
  if (mode === "resolve") return `FINISH SESSION: You, the recorder, MUST choose exactly one outcome in changes.status: done if the whole request is completed, otherwise waiting (pending). Explain your choice in rationale. Do not ask the user to make this choice, return open/archived, or omit status. Preserve actual remaining work and uncertainty: pending need not imply someone was contacted, so never invent an external request or a reply. Cite real conversation results for done. For waiting, cite the remaining work, or use the host decision ref ${FINISH_PENDING_REF} when the dialogue provides no sufficient result evidence. This ref supports ONLY status=waiting, never completion, other fields or time. These finish-mode rules override ordinary instructions to preserve or omit status; clicking Finish itself is not proof of task completion. Reported time is independent of this outcome and still awaits the user.`;
  return "";
}
