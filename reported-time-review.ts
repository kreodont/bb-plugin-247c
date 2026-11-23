import type { Dossier, Extraction, Session, Transcript } from "./contracts.js";
import { PolicyError } from "./core/errors.js";

export const instructionScopeGuide = `Preserve the scope of user instructions: who, which session or phase, date, and any stated end condition. A historical "for now" or "do not log time yet" is not a permanent task policy. Do not silently carry a temporary opt-out into later work after its original blocker or phase ends. Keep explicit standing restrictions until revoked. If scope is unclear, surface the ambiguity; do not invent an expiry or ignore the restriction. When recording a temporary instruction, retain its exact quote and add a dated, attributed decision describing the supported scope. Never turn it into a global knowledge rule.`;

// This is a review trigger, not a parser for billable hours. Never copy an
// amount from a customer estimate into the time journal.
export function spentTimeSignals(transcript: Transcript) {
  return transcript.messages.filter(message => message.role !== "context" &&
    /(?:time\s+already\s+taken|already\s+spent|already\s+taken|уже\s+потрачено|затраченное\s+время)/iu.test(message.text))
    .map(message => message.ref);
}

export function checkReportedTimeReview(extraction: Extraction, transcript: Transcript,
  context?: Session["reportedTimeContext"], acceptedFacts: Dossier["facts"] = []) {
  const omission = extraction.reportedTimeOmission;
  if (extraction.reportedTime) {
    if (omission) throw new PolicyError("Return either reportedTime or reportedTimeOmission, not both.");
    return;
  }
  if (!omission) {
    if (spentTimeSignals(transcript).length && !context?.alreadyReported) {
      throw new PolicyError("The conversation mentions time already taken but has no reported-time proposal or omission explanation. Return reportedTime with supported current-day work, or reportedTimeOmission with a specific reason. Never copy customer estimate hours automatically.");
    }
    return;
  }
  const messages = new Map(transcript.messages.map(message => [message.ref, message]));
  const facts = new Map(extraction.facts.map((fact, index) => [`fact:${index}`, fact]));
  const accepted = new Map(acceptedFacts.map(fact => [fact.id, fact]));
  for (const ref of omission.evidenceRefs) {
    if (!facts.has(ref) && !accepted.has(ref)) throw new PolicyError("The reported-time omission references a missing fact.");
  }
  if (omission.reasonCode !== "user_instruction") return;
  if (!omission.instructionScope || !omission.evidenceRefs.length) {
    throw new PolicyError("A user time opt-out needs instructionScope and cited user evidence. Use scope_unclear when applicability is unresolved.");
  }
  for (const ref of omission.evidenceRefs) {
    const fact = facts.get(ref);
    const historical = accepted.get(ref);
    if (fact) {
      if (!["decision", "user_instruction"].includes(fact.kind) || !fact.citations.every(citation => messages.get(citation.messageRef)?.role === "user")) {
        throw new PolicyError("A user time opt-out must cite the user's own instruction, not an assistant's interpretation.");
      }
      if (omission.instructionScope === "current_session" && fact.citations.some(citation => {
        const message = messages.get(citation.messageRef)!;
        return message.source && message.source.threadId !== transcript.threadId;
      })) throw new PolicyError("An earlier conversation's opt-out is not a current-session instruction. Check its phase or standing scope, or return scope_unclear.");
    } else if (historical) {
      // Older paraphrased decisions can be assistant claims. Only the accepted
      // exact user instruction is eligible, with its scope explicitly reviewed.
      if (historical.kind !== "user_instruction" || omission.instructionScope === "current_session") {
        throw new PolicyError("Historical context cannot establish a current-session time opt-out. Cite an accepted user_instruction with supported phase/standing scope, or return scope_unclear.");
      }
    }
  }
}

export function reportedTimeReviewWarning(extraction: Extraction): string | null {
  const omission = !extraction.reportedTime && extraction.reportedTimeOmission;
  return omission ? `${omission.reasonCode === "scope_unclear" ? "Reported time needs clarification" : "Reported time was not proposed"}: ${omission.reason}` : null;
}
