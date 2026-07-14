import { parseTimePhrase } from './time.js';

export type ParsedFilters = {
  text: string;
  site?: string[];
  folder?: string[];
  before?: number;
  after?: number;
  sources?: Array<'bookmark' | 'tab' | 'history'>;
  tags?: string[];
  timePhrase?: string;
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(value: string): number | null {
  const m = DATE_RE.exec(value);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const d = parseInt(m[3], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  // Reject calendar-overflow dates (e.g. 2025-02-30) via round-trip check.
  const ms = Date.UTC(y, mo - 1, d);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return y * 10000 + mo * 100 + d; // just for validation; caller picks epoch
}

// Valid hostname: simple ASCII single- or multi-label host, no dot required (accepts localhost).
const SIMPLE_HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

function parseSiteHost(value: string): string | null {
  try {
    const host = new URL('http://' + value).hostname.toLowerCase();
    return SIMPLE_HOST_RE.test(host) ? host : null;
  } catch {
    return null;
  }
}

/**
 * Parses structured filter tokens from a rewritten (normalised) query string.
 *
 * Token types consumed (and removed from `text`):
 *   site:<host>        → site[]
 *   in:<path>          → folder[]
 *   tag:<name>         → tags[]
 *   before:YYYY-MM-DD  → before (end-of-day UTC)
 *   after:YYYY-MM-DD   → after  (start-of-day UTC)
 *   @tabs / @bookmarks / @history → sources[]
 *   NL time phrase     → before/after/timePhrase
 *
 * Everything else stays in `text`.
 */
export function parseFilters(rewritten: string, now?: number): ParsedFilters {
  const ts = now ?? Date.now();

  const site: string[] = [];
  const folder: string[] = [];
  const tags: string[] = [];
  const sourcesSet = new Set<'bookmark' | 'tab' | 'history'>();
  let before: number | undefined;
  let after: number | undefined;
  let timePhrase: string | undefined;

  // We'll collect tokens that stay in text.
  const textTokens: string[] = [];

  // Split input into tokens, preserving quoted phrases as single tokens.
  const rawTokens = tokenise(rewritten);

  // Step 1: strip before:/after: explicit date filters first,
  //         accumulate unknown tokens for NL time scanning.
  const remaining: string[] = [];

  for (const tok of rawTokens) {
    // Quoted phrase → stays in text unconditionally
    if (tok.startsWith('"')) {
      remaining.push(tok);
      continue;
    }

    const lower = tok.toLowerCase();

    // before:YYYY-MM-DD
    if (lower.startsWith('before:')) {
      const val = tok.slice('before:'.length);
      const parsed = parseDate(val);
      if (parsed !== null) {
        const y = Math.floor(parsed / 10000);
        const mo = Math.floor((parsed % 10000) / 100);
        const d = parsed % 100;
        before = Date.UTC(y, mo - 1, d, 23, 59, 59, 999);
      } else {
        remaining.push(tok); // malformed → stays in text
      }
      continue;
    }

    // after:YYYY-MM-DD
    if (lower.startsWith('after:')) {
      const val = tok.slice('after:'.length);
      const parsed = parseDate(val);
      if (parsed !== null) {
        const y = Math.floor(parsed / 10000);
        const mo = Math.floor((parsed % 10000) / 100);
        const d = parsed % 100;
        after = Date.UTC(y, mo - 1, d, 0, 0, 0, 0);
      } else {
        remaining.push(tok); // malformed → stays in text
      }
      continue;
    }

    remaining.push(tok);
  }

  // Step 2: scan UNQUOTED tokens only for NL time phrase.
  // Replace quoted tokens with \x01N\x01 markers to preserve their positions.
  // Scan contiguous non-marker runs for a time-phrase match so that a quoted
  // token interleaved inside the phrase (e.g. last "foo" 7 days) correctly
  // prevents matching — the join-then-replace approach was a no-op in that case.
  const quotedCache: string[] = [];
  const markedRemaining = remaining.map(tok => {
    if (tok.startsWith('"')) {
      const marker = `\x01${quotedCache.length}\x01`;
      quotedCache.push(tok);
      return marker;
    }
    return tok;
  });

  // Longest phrase: "last N days/weeks/months" = 3 tokens; today/yesterday = 1.
  const MAX_TIME_TOKENS = 3;
  let timeTokenStart = -1;
  let timeTokenEnd = -1;
  let timePhraseResult: { from: number; to: number; consumed: string } | null = null;

  for (let i = 0; i < markedRemaining.length && timePhraseResult === null; i++) {
    if (markedRemaining[i].startsWith('\x01')) continue; // skip quoted-token markers
    for (let j = Math.min(markedRemaining.length, i + MAX_TIME_TOKENS); j > i && timePhraseResult === null; j--) {
      const slice = markedRemaining.slice(i, j);
      if (slice.some(t => t.startsWith('\x01'))) continue; // non-contiguous run
      const candidate = slice.join(' ');
      const result = parseTimePhrase(candidate, ts);
      if (result && result.consumed === candidate) {
        timeTokenStart = i;
        timeTokenEnd = j;
        timePhraseResult = result;
      }
    }
  }

  let workingTokens: string[];
  if (timePhraseResult !== null) {
    timePhrase = timePhraseResult.consumed;
    // Merge with explicit before/after: NL sets the base, explicit narrows.
    before = before !== undefined ? Math.min(before, timePhraseResult.to) : timePhraseResult.to;
    after = after !== undefined ? Math.max(after, timePhraseResult.from) : timePhraseResult.from;
    workingTokens = [...markedRemaining.slice(0, timeTokenStart), ...markedRemaining.slice(timeTokenEnd)];
  } else {
    workingTokens = markedRemaining;
  }

  // Step 3: restore quoted tokens from markers before filtering.
  const afterTimeTokens = workingTokens.map(tok => {
    if (tok.startsWith('\x01') && tok.endsWith('\x01')) {
      return quotedCache[parseInt(tok.slice(1, -1), 10)];
    }
    return tok;
  });

  for (const tok of afterTimeTokens) {
    if (tok.startsWith('"')) {
      textTokens.push(tok);
      continue;
    }

    const lower = tok.toLowerCase();

    if (lower.startsWith('site:')) {
      const val = tok.slice('site:'.length);
      const host = parseSiteHost(val);
      if (host) {
        site.push(host);
      } else {
        textTokens.push(tok);
      }
      continue;
    }

    if (lower.startsWith('in:')) {
      folder.push(tok.slice('in:'.length).toLowerCase());
      continue;
    }

    if (lower.startsWith('tag:')) {
      tags.push(tok.slice('tag:'.length).toLowerCase());
      continue;
    }

    if (lower === '@tabs') { sourcesSet.add('tab'); continue; }
    if (lower === '@bookmarks') { sourcesSet.add('bookmark'); continue; }
    if (lower === '@history') { sourcesSet.add('history'); continue; }

    // Unknown token (including unknown key:value) → stays in text
    if (tok.length > 0) textTokens.push(tok);
  }

  const result: ParsedFilters = {
    text: textTokens.join(' '),
  };

  if (site.length > 0) result.site = site;
  if (folder.length > 0) result.folder = folder;
  if (tags.length > 0) result.tags = tags;
  if (sourcesSet.size > 0) result.sources = [...sourcesSet];
  if (before !== undefined) result.before = before;
  if (after !== undefined) result.after = after;
  if (timePhrase !== undefined) result.timePhrase = timePhrase;

  return result;
}

/** Split a normalised query string into tokens, keeping "quoted phrases" intact. */
function tokenise(input: string): string[] {
  const tokens: string[] = [];
  const re = /"[^"]*"|[^\s]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    tokens.push(m[0]);
  }
  return tokens;
}
