// What a typed word may match. The text index compares whole words, so other
// endings and the letter ё have to be listed. Each form is an exact word: «визы»
// finds «виза», not «визит». The tables are not a dictionary. A form that does
// not exist matches nothing.

export type SearchTerm = { text: string; word: boolean };
/** Quotes mean an exact phrase and identifiers stay exact. Only an ordinary
 * unquoted word also matches its other forms and longer words. */
export function searchTerms(query: string): SearchTerm[] {
  return [...query.matchAll(/"([^"]*)"|([^\s"]+)/gu)].flatMap(part => {
    const text = part[1] ?? part[2].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    return /[\p{L}\p{N}]/u.test(text) ? [{ text, word: part[1] === undefined && /^[\p{L}\p{M}]+$/u.test(text) }] : [];
  });
}

const cyrillic = /^[а-яё]+$/u, MIN_STEM = 3;
// The end of a stem, and the endings it can take. "_" is no ending.
const endings = ([
  [/[бвдзлмнпрстф]$/u, "_ а о у ы е ом ой ою ов ам ами ах"], // договор, цена
  [/[гжкхцчшщ]$/u, "_ а о у ы и е ом ем ой ей ою ею ов ев ам ами ах ь ью"], // заявка, месяц, помощь
  [/[бвдзлмнпрстфаеиоуыэюяь]$/u, "ь й я ю и е ем ей ев ям ями ях ью"], // модель, версия, статья
  [/[бвдзлмнпрстфц]$/u, "ый ой ая ое ые ого ому ым ом ых ыми ую ою"], // новый
  [/[гжкнхчшщ]$/u, "ий ой ая яя ое ее ие ого его ому ему им ом ем их ими ую юю ей ою"], // клиентский, последний
  [/[аеиоуыэюя]$/u, "ть л ла ло ли ться лся лась лось лись"], // проверить
] as [RegExp, string][]).map(([stem, list]) => ({ stem, list: list.split(" ").map(ending => ending === "_" ? "" : ending) }));

// A vowel comes and goes: заявка and заявок, настройка and настроек, статья and статей.
function shortForms(stem: string): string[] {
  const [, start, link, last] = /^(.+?)([йь]?)([гклмнц])$/u.exec(stem) ?? [];
  if (link) return [`${start}е${last}`];
  if (start && /[^аеиоуыэюя]$/u.test(start)) return ["о", "е"].flatMap(vowel => [start + vowel + last, `${start + vowel + last}ь`]);
  return /[^аеиоуыэюя]ь$/u.test(stem) ? [`${stem.slice(0, -1)}ей`] : [];
}
function longForms(word: string): string[] {
  const [, start, last, soft] = /^(.+)[ое]([гклмнц])(ь?)$/u.exec(word) ?? [], ending = soft ? "я" : "а";
  if (start) return /[аеиоуыэюя]$/u.test(start) ? [`${start}й${last}${ending}`] : [start + last + ending, `${start}ь${last}${ending}`];
  return /[^аеиоуыэюя]ей$/u.test(word) ? [`${word.slice(0, -2)}ья`] : [];
}
// ё is usually typed as е, and a word has at most one.
const withYo = (word: string) => word.includes("ё") ? [word, word.replaceAll("ё", "е")]
  : [word, ...[...word].flatMap((letter, i) => letter === "е" ? [`${word.slice(0, i)}ё${word.slice(i + 1)}`] : [])];

/** The typed word itself, with е and ё treated as the same letter. */
export function spellings(word: string): string[] {
  const lower = word.toLocaleLowerCase("ru");
  return cyrillic.test(lower) ? withYo(lower) : [lower];
}

/** Other forms of the word that do not start with what was typed. */
export function wordForms(word: string): string[] {
  const typed = spellings(word), forms = new Set<string>();
  if (cyrillic.test(typed[0])) {
    for (const known of [typed[0], ...longForms(typed[0])]) for (const { stem: fits, list } of endings) for (const ending of list) {
      const stem = known.slice(0, known.length - ending.length);
      if (!known.endsWith(ending) || stem.length < MIN_STEM || !fits.test(stem)) continue;
      for (const form of [...list.map(other => stem + other), ...list.includes("ь") || list.includes("") ? shortForms(stem) : []]) for (const spelling of withYo(form)) forms.add(spelling);
    }
  } else if (/^[a-z]{4,}$/u.test(typed[0])) {
    const base = typed[0];
    if (/[^aeiou]ies$/u.test(base)) forms.add(`${base.slice(0, -3)}y`);
    else if (/[^aeiou]y$/u.test(base)) forms.add(`${base.slice(0, -1)}ies`);
    else if (/(?:s|x|z|ch|sh)es$/u.test(base)) forms.add(base.slice(0, -2));
    if (/[^su]s$/u.test(base)) forms.add(base.slice(0, -1));
  }
  return [...forms].filter(form => !typed.some(start => form.startsWith(start)));
}

const escaped = (text: string) => text.toLocaleLowerCase("ru").replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
function termPattern({ text, word }: SearchTerm): RegExp {
  if (!word) return new RegExp(escaped(text), "u");
  const forms = wordForms(text);
  return new RegExp([...spellings(text), ...forms.length ? [`(?<![\\p{L}\\p{N}])(?:${forms.join("|")})(?![\\p{L}\\p{N}])`] : []].join("|"), "u");
}
/** Tests lowercase text that is not in the index, such as saved notes. */
export function textMatcher(query: string): (text: string) => boolean {
  const patterns = searchTerms(query).map(termPattern);
  return text => patterns.length > 0 && patterns.every(pattern => pattern.test(text));
}
/** Where the text first mentions the query, or -1. */
export function firstMatch(text: string, query: string): number {
  const lower = text.toLocaleLowerCase("ru"), found = searchTerms(query).map(term => lower.search(termPattern(term))).filter(index => index >= 0);
  return found.length ? Math.min(...found) : -1;
}
