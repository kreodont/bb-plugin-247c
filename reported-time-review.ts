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
  const known = (ref: string) => facts.has(ref) || accepted.has(ref);
  if (omission.reasonCode !== "user_instruction") {
    if ([...omission.evidenceRefs, ...(omission.instructionEvidenceRefs ?? [])].some(ref => !known(ref))) {
      throw new PolicyError("The reported-time omission references a missing fact.");
    }
    return;
  }
  const clarify = (reason: string) => {
    // Keep the other review results. Never turn an unsupported opt-out into
    // either a standing instruction or a positive time estimate.
    extraction.reportedTimeOmission = { reasonCode: "scope_unclear", reason,
      evidenceRefs: [...new Set([...omission.evidenceRefs, ...(omission.instructionEvidenceRefs ?? [])].filter(known))] };
  };
  const directInstruction = (ref: string) => {
    const fact = facts.get(ref);
    const historical = accepted.get(ref);
    if (fact) {
      return ["decision", "user_instruction"].includes(fact.kind) && fact.citations.length > 0
        && fact.citations.every(c => messages.get(c.messageRef)?.role === "user")
        && fact.citations.some(c => fact.text.trim() === c.quote.trim());
    }
    return historical?.kind === "user_instruction";
  };
  // Legacy replies mix context and instructions in evidenceRefs. Select only
  // already cited, verbatim user facts; never search for a different decision.
  const instructions = omission.instructionEvidenceRefs ?? omission.evidenceRefs.filter(directInstruction);
  if (!instructions.length || instructions.some(ref => !directInstruction(ref))) {
    clarify("The review did not identify a direct user instruction supporting the time opt-out. Confirm whether time should be reported for this work.");
    return;
  }
  if ([...omission.evidenceRefs, ...instructions].some(ref => !known(ref))) {
    clarify("The time opt-out references unavailable evidence. Confirm which instruction applies to this work.");
    return;
  }
  if (!omission.instructionScope) {
    clarify("The time opt-out does not establish which session or phase it covers. Confirm its scope before reporting time.");
    return;
  }
  if (omission.instructionScope === "current_session" && instructions.some(ref => {
    const fact = facts.get(ref);
    return !fact || fact.citations.some(c => {
      const source = messages.get(c.messageRef)?.source;
      return source && source.threadId !== transcript.threadId;
    });
  })) {
    clarify("An earlier conversation's instruction does not establish a current-session time opt-out. Confirm whether its phase or standing scope covers this work.");
    return;
  }
  omission.instructionEvidenceRefs = [...new Set(instructions)];
}

export function reportedTimeReviewWarning(extraction: Extraction): string | null {
  const omission = !extraction.reportedTime && extraction.reportedTimeOmission;
  return omission ? `${omission.reasonCode === "scope_unclear" ? "Reported time needs clarification" : "Reported time was not proposed"}: ${omission.reason}` : null;
}
