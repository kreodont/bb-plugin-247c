import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { sessionSchema, type KnowledgeEntry } from "./contracts.js";
import { notePassage, RELATED_LIMIT, RelatedNotes } from "./related-notes.js";
import { fixture } from "./test-support.js";

const hosts: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => { for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); });
const note = (id: string, title: string, body: string, taskId = "other"): KnowledgeEntry => ({ kind: "conversation", id, title, body, tags: [], evidenceRefs: ["m1"], taskId, taskTitle: "Earlier task", sessionId: "s", threadId: "t", proposalId: "p", createdAt: "2026-11-20T10:00:00.000Z" });
const library = (notes: KnowledgeEntry[]) => { let reads = 0; const related = new RelatedNotes({ knowledgeVersion: () => String(notes.length), allKnowledge: () => { reads++; return notes; } }); return { related, reads: () => reads }; };
const task = (title: string, facts: string[] = [], id = "current") => ({ task: { id, title }, projection: { summary: null, nextStep: null }, facts: facts.map(text => ({ text })) }) as unknown as Parameters<RelatedNotes["find"]>[0];
const notes = [
  note("tax", "Web orders without a tax code", "If an order from the web shop has no tax code, its invoice is created without VAT. Check the tax code before the invoice goes out."),
  note("export", "Nightly export stops", "The storage token expires at midnight. Renew it before the nightly export."),
  note("ru", "Выгрузка отчёта по складу", "Выгрузка склада падает, если в отчёте больше тысячи строк. Разбейте выгрузку по датам."),
  ...Array.from({ length: 12 }, (_, i) => note(`n${i}`, `Meeting room ${i}`, `Room ${i} has a projector and chairs. Please book it with the office.`)),
];

it("finds the lesson of another task by its rare words and ignores politeness", () => {
  const { related } = library(notes), titles = (value: ReturnType<typeof task>) => related.find(value).map(({ entry }) => entry.id);
  expect(titles(task("Prepare the invoice for order 6108", ["The order from the web shop has an empty tax code."]))).toEqual(["tax"]);
  expect(titles(task("Не выгружается отчёт склада", ["Выгрузка отчёта склада обрывается."]))).toEqual(["ru"]);
  expect(titles(task("Could you please help with this?", ["Hello team, please make sure about the office."]))).toEqual([]);
  // The word is in a detail only. The task is about something else.
  expect(titles(task("Holiday plans", ["Someone also mentioned the nightly export token at midnight."]))).toEqual([]);
});

it("prefers what other tasks learned and keeps one note of the same task", () => {
  const same = [1, 2, 3].map(i => note(`own${i}`, "Tax code on web orders", "The tax code is missing on web orders.", "current"));
  const { related } = library([...notes, ...same]), found = related.find(task("Tax code missing on web orders", ["The invoice has no VAT."])).map(({ entry }) => entry.id);
  expect(found.filter(id => id.startsWith("own"))).toHaveLength(1); expect(found).toContain("tax");
});

it("keeps the context small, whole for short notes and focused for long ones", () => {
  const long = `${"Unrelated introduction about chairs and rooms. ".repeat(60)}The tax code of a web order decides the VAT on its invoice. ${"More about rooms. ".repeat(60)}`;
  const { related } = library([...notes, note("long", "Tax code, invoices and web orders", long)]), text = related.brief(task("Invoice without VAT: tax code on a web order"));
  expect(text.length).toBeLessThanOrEqual(RELATED_LIMIT);
  const sent = JSON.parse(text.slice(text.indexOf("\n") + 1)) as { id: string; title: string; saved: string; text: string }[];
  expect(sent.find(n => n.id === "tax")).toMatchObject({ title: "Web orders without a tax code", saved: "2026-11-20", fromTask: "Earlier task", text: notes[0].body });
  expect(sent.find(n => n.id === "long")!.text).toContain("decides the VAT");
  expect(notePassage("---\nname: x\n---\nPlain", ["plain"], 100)).toBe("Plain");
  expect(related.brief(task("Water the plants"))).toBe("");
});

it("reads the library again only after it changes", () => {
  const { related, reads } = library([...notes]), subject = task("Tax code missing on a web order", ["No VAT on the invoice."]);
  related.brief(subject); related.brief(subject); expect(reads()).toBe(1);
});

it("gives a new work chat the accepted notes with its dossier, and only while the setting is on", async () => {
  const f = await fixture(); hosts.push(f);
  const add = (title: string, body: string) => f.repo.importKnowledge({ requestId: randomUUID(), source: { label: "Notes", hostId: "host_test", rootPath: "/notes" }, documents: [{ relativePath: `${title}.md`, title, body, tags: [], modifiedAt: null }] });
  for (let i = 0; i < 12; i++) add(`Meeting room ${i}`, `Room ${i} has a projector.`);
  add("Web orders without a tax code", "If an order from the web shop has no tax code, its invoice is created without VAT.");
  const task = f.repo.create({ title: "Prepare the invoice for web order 6108", description: "The order has no tax code.", requestId: randomUUID() });
  const session = sessionSchema.parse(await f.harness.behavior.callRpc("start", { ...f.startInput(task.id, task.revision), criteria: [] }));
  const context = () => f.harness.inspection.registrations.instructionProvider!({ threadId: session.workerThreadId!, projectId: "proj_personal" })!;
  expect(context()).toContain("CURRENT ACCEPTED TASK SNAPSHOT"); expect(context().indexOf("RELATED SAVED NOTES")).toBeGreaterThan(context().indexOf("CURRENT ACCEPTED TASK SNAPSHOT"));
  expect(context()).toContain("Web orders without a tax code"); expect(context()).not.toContain("projector");
  add("Tax code of web orders in Spain", "A web order from Spain needs the tax code of the region on its invoice."); expect(context()).toContain("Spain");
  await f.harness.behavior.setSettings({ relatedNotes: false });
  expect(context()).toContain("CURRENT ACCEPTED TASK SNAPSHOT"); expect(context()).not.toContain("RELATED SAVED NOTES");
  expect(f.harness.inspection.registrations.instructionProvider!({ threadId: "thr_unrelated", projectId: "proj_personal" })).toBeNull();
});
