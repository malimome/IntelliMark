export interface Chunk {
  index: number;
  text: string;
  start: number;
  end: number;
}

const SENTENCE_RE = /[.!?][\s"')\]]/g;
const PARAGRAPH_RE = /\n\n/g;

/**
 * Splits text into ~2000-char chunks with 200-char overlap, preferring
 * sentence boundaries within a slack window; hard-cuts if no boundary found.
 * Empty/short input yields at most one chunk.
 */
export function chunkText(
  text: string,
  opts?: { size?: number; overlap?: number; slack?: number },
): Chunk[] {
  const size = opts?.size ?? 2000;
  const overlap = opts?.overlap ?? 200;
  const slack = opts?.slack ?? 200;

  if (text.length === 0) return [];
  if (text.length <= size) return [{ index: 0, text, start: 0, end: text.length }];

  const chunks: Chunk[] = [];
  let pos = 0;

  while (pos < text.length) {
    const remaining = text.length - pos;

    if (remaining <= size) {
      chunks.push({ index: chunks.length, text: text.slice(pos), start: pos, end: text.length });
      break;
    }

    // Search window: [pos+size-slack, pos+size+slack]
    const windowStart = pos + size - slack;
    const windowEnd = Math.min(pos + size + slack, text.length);

    let boundary = -1;

    // Search backwards from windowEnd for a sentence terminator in window
    SENTENCE_RE.lastIndex = windowStart;
    let m: RegExpExecArray | null;
    while ((m = SENTENCE_RE.exec(text)) !== null) {
      if (m.index > windowEnd) break;
      boundary = m.index + 1; // cut after the punctuation char
    }

    // Fall back to paragraph break
    if (boundary === -1) {
      PARAGRAPH_RE.lastIndex = windowStart;
      while ((m = PARAGRAPH_RE.exec(text)) !== null) {
        if (m.index > windowEnd) break;
        boundary = m.index + 2;
      }
    }

    // Hard cut if still no boundary
    const end = boundary !== -1 ? boundary : pos + size;
    const clampedEnd = Math.min(end, text.length);

    chunks.push({
      index: chunks.length,
      text: text.slice(pos, clampedEnd),
      start: pos,
      end: clampedEnd,
    });

    // Next chunk starts at end - overlap, but must advance by at least 1
    const next = Math.max(clampedEnd - overlap, pos + 1);
    pos = next;
  }

  return chunks;
}
