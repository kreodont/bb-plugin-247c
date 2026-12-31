import { expect, it } from "vitest";
import { validateSettings } from "../settings.js";
import { comparableText, parseDraftConfig } from "./contracts.js";
import { inspectDraft, parseReview, replyDrafts, reviewPrompt } from "./review.js";
import { isStyleRead } from "./style.js";

const value = JSON.stringify({ skill: "work-style", model: "review", providerId: "work",
  checks: ["signoff", "long-dash", "long-sentence", "formatting"] });
const config = parseDraftConfig(value)!;
const fence = (text: string) => "```text\n" + text + "\n```";
const caption = "Slack · [Team](https://example.org/message/123)";
it("requires explicit settings, a user skill name and bounded relative Markdown references", () => {
  expect(parseDraftConfig("")).toBeNull();
  expect(validateSettings({ draftChecks: value })).toEqual({ draftChecks: value });
  for (const bad of [{ skill: "../secrets" }, { references: ["references/../hidden.md"] }, { references: ["other.txt"] },
    { token: "secret" }, { providerId: "" }, { model: "" }])
    expect(() => validateSettings({ draftChecks: JSON.stringify({ ...config, ...bad }) })).toThrow("draftChecks");
});

it("selects only complete reply blocks, with indices matching BB within the language", () => {
  const text = ["Log", fence("processing"), "```sql\nSELECT 1\n```", caption, fence("One.\n\nTwo."),
    "Ответ по почте", "~~~text\nReady.\n~~~", caption, "```text\nIncomplete"].join("\n\n");
  expect(replyDrafts(text)).toEqual([
    { index: 1, text: "One.\n\nTwo.", channel: "slack", linked: true },
    { index: 2, text: "Ready.", channel: "unspecified", linked: false },
  ]);
  expect(replyDrafts([caption, "````text\nhello\n```", ""].join("\n"))).toEqual([]);
  expect(replyDrafts("Here is a sample\n\n" + fence("Do not send."))).toEqual([]);
  for (const body of ["", "  ", "$ echo hi", "{ \"a\": 1 }", "SELECT id FROM data", "Traceback (last call)"])
    expect(replyDrafts(caption + "\n\n" + fence(body))).toEqual([]);
  expect(replyDrafts("````markdown\n" + caption + "\n" + fence("Inner") + "\n````")).toEqual([]);
  for (const label of ["Slack logs", "Incoming email", "Original Slack message", "Входящее письмо", "Цитата из Jira"])
    expect(replyDrafts(label + "\n\n" + fence("Not a draft."))).toEqual([]);
  const quote = [caption, ...fence("Received.").split("\n")].map(s => "> " + s).join("\n");
  expect(replyDrafts(quote + "\n\n" + caption + "\n" + fence("Ready."))).toMatchObject([{ index: 1, text: "Ready." }]);
});

it("keeps destinations and comments out of the review and requests same-language revisions in the same pass", () => {
  const content = "Yes — " + "word ".repeat(38) + "now.\n* one\nThanks!";
  const draft = replyDrafts("Private details\n\n" + caption + "\n" + fence(content))[0];
  const prompt = reviewPrompt(config, "The guide", [draft]);
  expect(prompt).toContain("ORIGINAL language");
  expect(prompt).toContain('"rewrite":null');
  expect(prompt).not.toContain("Private details");
  expect(prompt).not.toContain("example.org");
  expect(JSON.parse(prompt.split("\n\n").at(-1)!).drafts).toEqual([{ index: 0, text: content, channel: "slack" }]);
  expect(inspectDraft(draft, config).warnings).toHaveLength(4);
  expect(inspectDraft(draft, { ...config, checks: [] }).warnings).toEqual([]);
  expect(inspectDraft({ ...draft, text: "*AB-12" }, config).warnings).toEqual([]);
  expect(comparableText("  A  \r\n\r\nB\r\n")).toBe("  A  \n\nB");
});

it("does not give a draft a pass for malformed or mismatched model output", () => {
  const a = { index: 0, issues: ["Use a shorter reply."] }, b = { index: 2, issues: [] };
  const data = (drafts: unknown[]) => JSON.stringify({ drafts });
  expect(parseReview("```json\n" + data([b, a]) + "\n```", [0, 2]).get(0)).toEqual(a);
  const parsed = parseReview(data([{ ...b, rewrite: 42 }, { ...a, rewrite: "Please confirm." }]), [0, 2]);
  expect(parsed.get(0)).toEqual({ ...a, rewrite: "Please confirm." });
  expect(parsed.get(2)).toEqual({ ...b, rewrite: null });
  for (const bad of ["ok", data([a]), data([a, a]), data([a, { ...b, index: 3 }]), data([a, { ...b, issues: [""] }]),
    data([a, { ...b, send: true }]), data([a, { ...b, issues: ["x".repeat(361)] }])])
    expect(() => parseReview(bad, [0, 2])).toThrow();
});

it("counts only successful reads of the selected skill before the message in the same root turn", () => {
  const style = { path: "/personal/work-style/SKILL.md", receipt: "known-revision", text: "Guide" };
  const file = { type: "fileRead", status: "completed", path: style.path };
  const event = (item: object, seq = 2, turnId = "t") => isStyleRead({
    scope: { kind: "turn", turnId }, type: "item/completed", seq, data: { item },
  } as Parameters<typeof isStyleRead>[0], "t", 3, style);
  expect(event(file)).toBe(true);
  expect(event(file, 3)).toBe(false);
  expect(event(file, 1, "other")).toBe(false);
  expect(event({ ...file, status: "failed" })).toBe(false);
  expect(event({ ...file, parentToolCallId: "nested" })).toBe(false);
  expect(event({ ...file, path: "/project/work-style/SKILL.md" })).toBe(false);
  expect(event({ type: "agentMessage", text: style.path })).toBe(false);
  const tool = { type: "toolCall", tool: "c247_draft_style", server: "bb", status: "completed", result: style.receipt };
  expect(event(tool)).toBe(true);
  expect(event({ ...tool, server: "external" })).toBe(false);
  expect(event({ ...tool, result: "old-revision" })).toBe(false);
  expect(event({ ...tool, status: "failed" })).toBe(false);
});
