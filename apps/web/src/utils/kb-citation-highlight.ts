type NormalizedText = {
  value: string;
  rawStarts: number[];
  rawEnds: number[];
};

const BLOCK_SELECTOR = "p,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,pre";
const MAX_HIGHLIGHT_MATCHES = 6;

/** Strips common Markdown syntax so raw chunk text matches rendered HTML text nodes. */
export function stripMarkdownSyntax(value: string): string {
  return value
    .replace(/\r\n/g, "\n")
    // Remove fenced code block markers while keeping code body
    .replace(/^```[^\n]*\n?/gm, "")
    .replace(/^```\s*$/gm, "")
    // Remove table separator rows
    .replace(/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/gm, "")
    // Replace markdown images and links with visible text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    // Strip leading heading / blockquote / list / checkbox prefixes per line
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    // Strip emphasis & inline code wrappers
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    // Flatten table cell pipes
    .replace(/\|/g, " ")
    // Collapse trailing/extra spaces while keeping newlines
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[ \t]+|[ \t]+$/gm, "")
    .trim();
}

function normalizeWithOffsets(value: string): NormalizedText {
  let normalized = "";
  const rawStarts: number[] = [];
  const rawEnds: number[] = [];
  let pendingSpaceStart: number | null = null;

  for (let index = 0; index < value.length; index++) {
    const character = value[index] ?? "";
    if (/\s/.test(character)) {
      if (normalized && pendingSpaceStart === null) pendingSpaceStart = index;
      continue;
    }

    if (pendingSpaceStart !== null) {
      normalized += " ";
      rawStarts.push(pendingSpaceStart);
      rawEnds.push(index);
      pendingSpaceStart = null;
    }
    normalized += character.toLocaleLowerCase();
    rawStarts.push(index);
    rawEnds.push(index + 1);
  }

  return { value: normalized, rawStarts, rawEnds };
}

function textNodes(element: Element): Text[] {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    if (node.data && !node.parentElement?.closest("script,style,mark")) nodes.push(node);
    current = walker.nextNode();
  }
  return nodes;
}

function wrapTextRange(element: Element, start: number, end: number): HTMLElement | null {
  const nodes = textNodes(element);
  const rawLength = nodes.reduce((length, node) => length + node.data.length, 0);
  if (start < 0 || end > rawLength || start >= end) return null;

  const segments: { node: Text; start: number; end: number }[] = [];
  let offset = 0;
  for (const node of nodes) {
    const nodeEnd = offset + node.data.length;
    const segmentStart = Math.max(0, start - offset);
    const segmentEnd = Math.min(node.data.length, end - offset);
    if (segmentStart < segmentEnd) segments.push({ node, start: segmentStart, end: segmentEnd });
    offset = nodeEnd;
    if (offset >= end) break;
  }

  let firstMark: HTMLElement | null = null;
  for (const segment of segments.reverse()) {
    let selected = segment.node;
    if (segment.end < selected.data.length) selected.splitText(segment.end);
    if (segment.start > 0) selected = selected.splitText(segment.start);
    const mark = element.ownerDocument.createElement("mark");
    mark.className = "kb-citation-highlight";
    selected.parentNode?.replaceChild(mark, selected);
    mark.appendChild(selected);
    firstMark = mark;
  }
  return firstMark;
}

function candidatePhrases(value: string): string[] {
  const cleaned = stripMarkdownSyntax(value);
  const normalizedRaw = normalizeWithOffsets(value).value;
  const normalizedClean = normalizeWithOffsets(cleaned).value;

  const lines = cleaned
    .split(/\n+/)
    .map((line) => normalizeWithOffsets(line).value)
    .filter((line) => line.length >= 4);

  const sentences = cleaned
    .split(/[。！？；.!?;]+|\n+/)
    .map((sentence) => normalizeWithOffsets(sentence).value)
    .filter((sentence) => sentence.length >= 6);

  const ordered = [
    normalizedRaw,
    normalizedClean,
    ...lines,
    ...sentences.sort((left, right) => right.length - left.length),
  ].filter(Boolean);

  return [...new Set(ordered)];
}

/** Unwraps any previously inserted citation highlight marks. */
export function clearCitationHighlights(container: HTMLElement): void {
  const marks = Array.from(container.querySelectorAll("mark.kb-citation-highlight"));
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}

/** Highlights matching passages (including Markdown-formatted chunks) inside rendered HTML. */
export function highlightCitationText(
  container: HTMLElement,
  citationText: string,
  fallbackHeading?: string | null,
): HTMLElement | null {
  const candidates = candidatePhrases(citationText);
  if (!candidates.length && !fallbackHeading) return null;

  const blocks = Array.from(container.querySelectorAll(BLOCK_SELECTOR));
  if (!blocks.length) blocks.push(container);

  const highlightedBlocks = new Set<Element>();
  let firstMark: HTMLElement | null = null;
  let matchCount = 0;

  // First try matching exact full raw/cleaned text against a single block (best for <pre> & short passages)
  for (const candidate of candidates) {
    if (matchCount >= MAX_HIGHLIGHT_MATCHES) break;
    for (const block of blocks) {
      if (highlightedBlocks.has(block)) continue;
      const nodes = textNodes(block);
      const rawText = nodes.map((node) => node.data).join("");
      const normalized = normalizeWithOffsets(rawText);
      const matchStart = normalized.value.indexOf(candidate);
      if (matchStart < 0) continue;
      const firstRawOffset = normalized.rawStarts[matchStart];
      const lastRawOffset = normalized.rawEnds[matchStart + candidate.length - 1];
      if (firstRawOffset === undefined || lastRawOffset === undefined) continue;
      const mark = wrapTextRange(block, firstRawOffset, lastRawOffset);
      if (mark) {
        highlightedBlocks.add(block);
        if (!firstMark) firstMark = mark;
        matchCount += 1;
        break;
      }
    }
  }

  // Fallback: locate the section heading when chunk text differs significantly from rendered HTML
  if (!firstMark && fallbackHeading) {
    const headingCandidate = normalizeWithOffsets(stripMarkdownSyntax(fallbackHeading)).value;
    if (headingCandidate.length >= 2) {
      const headings = Array.from(container.querySelectorAll("h1,h2,h3,h4,h5,h6"));
      for (const heading of headings) {
        const nodes = textNodes(heading);
        const rawText = nodes.map((node) => node.data).join("");
        const normalized = normalizeWithOffsets(rawText);
        const matchStart = normalized.value.indexOf(headingCandidate);
        if (matchStart < 0) continue;
        const firstRawOffset = normalized.rawStarts[matchStart];
        const lastRawOffset = normalized.rawEnds[matchStart + headingCandidate.length - 1];
        if (firstRawOffset === undefined || lastRawOffset === undefined) continue;
        const mark = wrapTextRange(heading, firstRawOffset, lastRawOffset);
        if (mark) {
          firstMark = mark;
          break;
        }
      }
    }
  }

  return firstMark;
}
