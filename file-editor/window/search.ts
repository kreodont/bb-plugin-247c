// The first index is the unified line order in both @pierre layouts.
// In Split, the two copies of a context line share that index.
function codeRows(body: HTMLElement) {
  const raw = body.querySelector("pre");
  if (raw) return [[raw]];
  const rows = new Map<number, HTMLElement[]>();
  const root = body.querySelector("diffs-container")?.shadowRoot;
  root?.querySelectorAll<HTMLElement>("[data-content] [data-line]").forEach(line => {
    const index = parseInt(line.dataset.lineIndex ?? "", 10);
    const copies = rows.get(index);
    if (copies) copies.push(line);
    else rows.set(index, [line]);
  });
  return Array.from(rows.keys()).sort((a, b) => a - b).map(index => rows.get(index)!);
}

// A literal can span any number of syntax or word-diff tokens. Map its
// UTF-16 offsets back to the original text nodes without editing the DOM.
function textRange(line: HTMLElement, start: number, length: number) {
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = offset + (node as Text).length;
    if (start >= offset && start < end) range.setStart(node, start - offset);
    if (start + length <= end) {
      range.setEnd(node, start + length - offset);
      return range;
    }
    offset = end;
  }
  return range;
}

type Row = { copies: HTMLElement[]; offsets: number[]; first: number };

export function findMatches(body: HTMLElement, query: string) {
  const rows: Row[] = [];
  let count = 0;
  const highlights: Range[] = [];
  if (query) {
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
    for (const copies of codeRows(body)) {
      const text = copies[0].textContent ?? "";
      const offsets: number[] = [];
      const first = count;
      for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        offsets.push(match.index);
        // Keep navigation and counts exact even for a common character in
        // a multi-megabyte Raw patch. Only bound the background paint work.
        if (count < 1000) {
          for (const line of copies) highlights.push(textRange(line, match.index, query.length));
        }
        count++;
      }
      if (offsets.length) rows.push({ copies, first, offsets });
    }
  }
  return {
    count, highlights,
    at(index: number) {
      const row = rows.find(row => index >= row.first && index < row.first + row.offsets.length);
      return row?.copies.map(line => textRange(line, row.offsets[index - row.first], query.length)) ?? [];
    },
  };
}

export function revealMatch(body: HTMLElement, range: Range) {
  const rect = range.getBoundingClientRect();
  const viewport = body.getBoundingClientRect();
  if (rect.top < viewport.top || rect.bottom > viewport.bottom) {
    body.scrollTop += rect.top - viewport.top - Math.max(0, (body.clientHeight - rect.height) / 2);
  }
  // Diff columns scroll horizontally on their own, behind a sticky gutter.
  const pane = range.startContainer.parentElement?.closest<HTMLElement>("code[data-code]") ?? body;
  const bounds = pane.getBoundingClientRect();
  const left = bounds.left + (pane.querySelector<HTMLElement>("[data-gutter]")?.offsetWidth ?? 0);
  if (rect.left < left || rect.right > bounds.right) {
    pane.scrollLeft += rect.left - left - Math.max(0, (bounds.right - left - rect.width) / 2);
  }
}
