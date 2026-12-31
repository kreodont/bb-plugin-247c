import { expect, it } from "vitest";
import { safeRevision } from "./rewrite.js";

const revise = (text: string, candidate: string, channel = "slack") => safeRevision({ text, channel }, candidate);

it("accepts a terse correction of the named target, even when the explanation mentions another ID", () => {
  const correction = "Sorry, I meant AB-1234, the scheduled job. AB-1243 is the manual one.";
  expect(revise(correction, "*AB-1234")).toBe("*AB-1234");
  expect(revise("Sorry, I meant 007.2, the first one. 007.5 is manual.", "*007.2")).toBe("*007.2");
  expect(revise(correction, "*AB-1243")).toBeUndefined();
  expect(revise(correction, "*AB-1234", "email")).toBeUndefined();
  expect(revise("I meant 500 dollars, plus fees.", "*500")).toBeUndefined();
  expect(revise("Can you compare AB-1234 with AB-1243?", "*AB-1234")).toBeUndefined();
});

it("allows body edits that preserve details and language", () => {
  const body = "Hi Alex,\n\nCan you check INV-37 for $42.50 by Tuesday?\nhttps://example.org/items/37";
  expect(revise(body + "\n\nThanks!", body)).toBe(body);
  expect(revise("Подскажи, пожалуйста, заказ 15 готов?", "Заказ 15 готов?")).toBe("Заказ 15 готов?");
  expect(revise("I can't check it yet. Thanks!", "I cannot check it yet.")).toBe("I cannot check it yet.");
});

it.each([
  ["Hi Alex, is it ready?", "Hi Terry, is it ready?"],
  ["Alex said it was ready.", "Casey said it was ready."],
  ["UAT is ready.", "PROD is ready."],
  ["All done.", "Готово."],
  ["Ask Jen about that.", "Ask Tim about that."],
  ["Ask @alex, please.", "Ask @lee."],
  ["Please contact team@example.org.", "Contact team@example.com."],
  ["Review https://example.org/a", "Review https://example.org/b"],
  ["The job is ready.", "See https://example.org/a"],
  ["Please check INV-30.", "Check INV-03."],
  ["We owe €52.20.", "We owe $52.20."],
  ["Use 5%.", "Use 5."],
  ["The meeting is at 17:00.", "The meeting is at 17:30."],
  ["I might ship it today.", "I shipped it today."],
  ["We cannot deploy now.", "We can deploy now."],
  ["Выгрузка не готова.", "Выгрузка готова."],
  ["That works.", "I'll check."],
  ["See “Exact wording”.", "See “Other wording”."],
  ["Can we close it if approved?", "Close it."],
  ["All set.", "```text\nAll set.\n```"],
  ["All set.", "Revised: Done."],
  ["All set.", "Done.\u202e"],
  ["All set.", "  "],
  ["All set.", "All set."],
  ["All set.", "x".repeat(9000)],
])("keeps the original when the revision changes protected details or has invalid wrapping (%s)", (original, edited) => {
  expect(revise(original, edited)).toBeUndefined();
});
