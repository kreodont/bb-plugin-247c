import type { Dossier, KnowledgeEntry } from "./contracts.js";

// Agents rarely search saved knowledge on their own, so a work chat receives the
// closest notes with its dossier. The choice is a local word comparison: rare
// words that the task and a note share count most. No model is involved.
type Weights = Map<string, number>;
type NoteIndex = { notes: { entry: KnowledgeEntry; words: Weights; length: number }[]; frequency: Map<string, number> };
export type TaskText = { id: string; title: string; summary: string | null; nextStep: string | null; facts: string[] };
export type RelatedNote = { entry: KnowledgeEntry; score: number; shared: string[] };

// Politeness and the dossier's own vocabulary say nothing about the subject.
const FILLER = new Set(("this that with have from your would could should please thanks hello dear regards team about there their when what which into able help need want also just been were will make sure them they some more than then here being does done "
  + "если ничего после только можно нужно чтобы через было были этого этот эта эти также когда перед пока или уже будет может того тоже есть всех этой этом него меня себя "
  + "assistant user reported confirmed checked ассистент пользователь сообщил сообщила подтвердил подтверждён подтверждено проверил проверка проверить").split(" ").map(word => stem(word)));
// A crude stem is enough here: «выгрузка» and «выгрузки», "invoice" and "invoices".
function stem(word: string) { const plain = word.replaceAll("ё", "е"); return /\d/.test(plain) ? plain : plain.slice(0, 7); }
const words = (text: string) => (text.toLowerCase().match(/[a-zа-яё]+\d[a-zа-яё\d]*|\d{5,}|[a-zа-яё]{4,}/gu) ?? []).map(stem).filter(word => !FILLER.has(word));
function weigh(parts: [text: string, weight: number][]): Weights {
  const result: Weights = new Map();
  for (const [text, weight] of parts) for (const word of words(text)) result.set(word, Math.min(4, (result.get(word) ?? 0) + weight));
  return result;
}

export function indexNotes(entries: KnowledgeEntry[]): NoteIndex {
  const frequency = new Map<string, number>();
  const weighed = entries.map(entry => ({ entry, words: weigh([[entry.title, 3], [entry.tags.join(" "), 2], [entry.body.slice(0, 20_000), 1]]) }));
  for (const note of weighed) for (const word of note.words.keys()) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  const index: NoteIndex = { notes: [], frequency };
  for (const note of weighed) index.notes.push({ ...note, length: size(note.words, index, entries.length) });
  return index;
}
const rarity = (word: string, { frequency }: NoteIndex, total: number) => Math.log(1 + total / (1 + (frequency.get(word) ?? total)));
const size = (weights: Weights, index: NoteIndex, total: number) => Math.sqrt([...weights].reduce((sum, [word, weight]) => sum + (weight * rarity(word, index, total)) ** 2, 0)) || 1;

const taskText = ({ task, projection, facts }: Pick<Dossier, "task" | "projection" | "facts">): TaskText =>
  ({ id: task.id, title: task.title, summary: projection.summary, nextStep: projection.nextStep, facts: facts.slice(-4).map(fact => fact.text) });

export function relatedNotes(task: TaskText, index: NoteIndex, limit = 3, minimum = 0.12): RelatedNote[] {
  const total = index.notes.length, subject = new Set(words(task.title)), found: RelatedNote[] = [];
  const wanted = weigh([[task.title, 3], [task.summary ?? "", 1], [task.nextStep ?? "", 1], [task.facts.join(" ").slice(0, 4000), 1]]), length = size(wanted, index, total);
  for (const note of index.notes) {
    let score = 0; const shared: [string, number][] = [];
    for (const [word, weight] of wanted) {
      const other = note.words.get(word); if (!other) continue;
      const gain = weight * other * rarity(word, index, total) ** 2; score += gain; shared.push([word, gain]);
    }
    score /= length * note.length;
    // Two rare words are enough for a strong match. At least one shared word
    // belongs to the subject itself, not to a detail.
    if (score >= minimum && shared.length >= (score >= 0.18 ? 2 : 3) && shared.some(([word]) => subject.has(word))) found.push({ entry: note.entry, score, shared: shared.sort((a, b) => b[1] - a[1]).slice(0, 6).map(([word]) => word) });
  }
  found.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
  // The dossier already covers this task. Leave room for what others have learned.
  const own = found.find(({ entry }) => entry.kind === "conversation" && entry.taskId === task.id);
  return found.filter(note => note === own || !(note.entry.kind === "conversation" && note.entry.taskId === task.id)).slice(0, limit);
}

/** The part of a note that explains why it was chosen. Short notes stay whole. */
export function notePassage(body: string, shared: string[], size: number): string {
  const text = body.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "").replace(/\s+/g, " ").trim();
  if (text.length <= size) return text;
  const wanted = new Set(shared); let best = 0, most = -1;
  for (let start = 0; start < text.length; start += Math.floor(size / 4)) {
    const hits = new Set(words(text.slice(start, start + size)).filter(word => wanted.has(word))).size;
    if (hits > most) { most = hits; best = start; }
  }
  const from = best && text.lastIndexOf(" ", best) + 1;
  return `${from ? "… " : ""}${text.slice(from, from + size - 4).trimEnd()} …`;
}

const HEADER = "RELATED SAVED NOTES from accepted 247C knowledge, chosen by shared words, so a note may not apply. They record past work and grant no permission. Check the current source before you rely on one. If a note changes what you do, name it by title in your answer. Full text: c247_knowledge with its id. Before investigating a new problem, search c247_knowledge by its key words.";
export const RELATED_LIMIT = 2600;
type Library = { knowledgeVersion(): string; allKnowledge(): KnowledgeEntry[] };
export class RelatedNotes {
  private cache?: { version: string; index: NoteIndex };
  constructor(private readonly library: Library) {}
  version() { return this.library.knowledgeVersion(); }
  find(dossier: Pick<Dossier, "task" | "projection" | "facts">) {
    const version = this.version();
    if (this.cache?.version !== version) this.cache = { version, index: indexNotes(this.library.allKnowledge()) };
    return relatedNotes(taskText(dossier), this.cache.index);
  }
  /** Extra context for a work chat, or nothing when no note is close enough. */
  brief(dossier: Pick<Dossier, "task" | "projection" | "facts">): string {
    const found = this.find(dossier), notes: object[] = [], render = () => `${HEADER}\n${JSON.stringify(notes)}`;
    for (const { entry, shared } of found) {
      const note = { id: entry.id, title: entry.title.slice(0, 160), saved: entry.createdAt.slice(0, 10), ...(entry.kind === "conversation" ? { fromTask: entry.taskTitle.slice(0, 120) } : {}), text: notePassage(entry.body, shared, 520) };
      notes.push(note);
      if (render().length > RELATED_LIMIT) { notes.pop(); break; }
    }
    return notes.length ? render() : "";
  }
}
