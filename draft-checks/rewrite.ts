import { MAX_DRAFT_LENGTH } from "./contracts.js";
import type { Draft } from "./review.js";

type Original = Pick<Draft, "text" | "channel">;

// Compare the values themselves, including punctuation inside a URL, amount,
// date or identifier. Preserve order to catch swaps between people or records.
const address = /(?:https?:\/\/|www\.)[^\s<>]+|(?<![\p{L}\d._%+-])[\p{L}\d._%+-]+@[\p{L}\d.-]+\.[\p{L}]{2,}|[@#][\p{L}\d._-]+|(?<![\p{L}\d._-])[\p{L}\d._-]+\.[a-z]{2,}(?:\/[^\s<>]*)?/giu;
const value = /(?:[\p{Sc}+\-−]\s*)?[\p{L}\p{N}_]+(?:[./,:-][\p{L}\p{N}_]+)*[%‰]?|\p{Sc}/gu;
const units = /\b(?:USD|EUR|GBP|CAD|AUD|JPY|INR|CHF|dollars?|euros?|pounds?|days?|weeks?|months?|hours?|minutes?|am|pm|UTC|GMT|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|today|tomorrow|yesterday)\b/gi;
const protectedText = /`[^`\n]+`|"[^"\n]+"|“[^”\n]+”|«[^»\n]+»/g;
const condition = /\b(?:unless|if|until|before|after|pending|once)\b/gi;
const negative = /\b(?:not|no|never|cannot|without)\b|n['’]t\b|(?<!\p{L})(?:не|нет|без|нельзя)(?!\p{L})/giu;
const commitment = /\b(?:will|shall|promise|guarantee|commit|committed)\b|['’]ll\b/gi;
const uncertain = /\b(?:might|may|maybe|probably|possibly|likely|expect|estimate|assume|think|seems?|appears?)\b/i;

function anchors(text: string) {
  const links = (text.match(address) ?? []).map(s => s.replace(/[.,!?)]+$/, ""));
  const values = (text.match(value) ?? []).filter(s => /[\p{N}\p{Sc}]/u.test(s)).map(s => s.replace(/\s+/g, ""));
  return JSON.stringify([links, values, text.match(protectedText), text.match(units), text.match(condition),
    text.match(negative)?.length, text.match(commitment)?.length, uncertain.test(text)]);
}

// A terse correction can omit the explanation and the *other* identifier.
// Require an explicit target, never pick an arbitrary number from the message.
function shortCorrection({ text, channel }: Original, revision: string) {
  if (!["slack", "teams", "telegram", "discord", "whatsapp"].includes(channel)) return false;
  const target = /^(?:(?:sorry|oops|my mistake)[,!. ]+)?(?:i meant|correction:?)\s+([\p{L}\d_]+(?:[.-][\p{L}\d_]+)*)(?=[\s,.!]|$)/iu.exec(text.trim())?.[1];
  return !!target && /\d/.test(target) && revision.replace(/^\*/, "") === target &&
    !text.match(address) && !/[\p{Sc}%]/u.test(text) && !text.match(units) && !text.match(commitment) && !text.match(condition);
}

// A secondary, conservative check on the model. The user can always inspect
// both versions. These checks cannot establish semantic equivalence.
export function safeRevision(draft: Original, candidate: string | null | undefined): string | undefined {
  const original = draft.text.trim();
  const revised = candidate?.trim();
  if (!revised || revised === original || revised.length > Math.min(MAX_DRAFT_LENGTH, original.length + 256)) return;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069]|```|~~~|^(?:rewritten|revised|rewrite|draft|here['’]s (?:the|a) (?:rewrite|revision))\s*:/imu.test(revised)) return;
  if (shortCorrection(draft, revised)) return revised;
  if (anchors(original) !== anchors(revised)) return;
  for (const script of [/\p{Script=Cyrillic}/u, /\p{Script=Han}/u, /\p{Script=Arabic}/u]) {
    if (script.test(revised) !== script.test(original)) return;
  }
  // Do not transplant a greeting or a capitalized name from an example.
  const greeting = /^(?:hi|hello|dear|hey|привет|здравствуйте)[, ]+([\p{L}'’-]+)/iu;
  const addressee = greeting.exec(revised)?.[1];
  if (addressee && addressee !== greeting.exec(original)?.[1]) return;
  const words = new Set(original.match(/[\p{L}'’-]+/gu));
  for (const name of revised.matchAll(/(?<!\p{L})\p{Lu}[\p{L}'’-]+(?!\p{L})/gu)) {
    if (words.has(name[0])) continue;
    const start = !name.index || /[.!?\n]\s*$/.test(revised.slice(0, name.index));
    const subject = /^(?:\s+)(?:has|is|was|will|can|sent|said|asked|confirmed|approved|needs)\b/i.test(revised.slice(name.index + name[0].length));
    if (!start || /^\p{Lu}{2,}$/u.test(name[0]) || subject && !/^(?:It|We|This|That|There|What|Who)$/i.test(name[0])) return;
  }
  return revised;
}
