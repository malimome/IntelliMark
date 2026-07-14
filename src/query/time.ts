export type TimePhraseResult = { from: number; to: number; consumed: string };

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Scans `text` left-to-right and returns the first recognised NL time phrase.
 * Recognised phrases (whole-word only):
 *   today | yesterday | last N day(s) | last N week(s) | last N month(s)
 * N must be an integer in [1, 999].
 */
export function parseTimePhrase(text: string, now: number): TimePhraseResult | null {
  // Regex: word-boundary anchored, matches any of our phrases.
  // Group 1: "today"
  // Group 2: "yesterday"
  // Group 3: N from "last N day(s)"
  // Group 4: N from "last N week(s)"
  // Group 5: N from "last N month(s)"
  const re =
    /\b(today(?![\w]))\b|\b(yesterday(?![\w]))\b|\blast\s+([1-9]\d{0,2})\s+days?\b|\blast\s+([1-9]\d{0,2})\s+weeks?\b|\blast\s+([1-9]\d{0,2})\s+months?\b/;

  const m = re.exec(text);
  if (!m) return null;

  const consumed = m[0];

  if (m[1] !== undefined) {
    // today
    return { from: startOfLocalDay(now), to: now, consumed };
  }

  if (m[2] !== undefined) {
    // yesterday
    const todayStart = startOfLocalDay(now);
    const yesterdayStart = startOfLocalDay(now - 24 * 3600 * 1000);
    return { from: yesterdayStart, to: todayStart, consumed };
  }

  if (m[3] !== undefined) {
    // last N days
    const n = parseInt(m[3], 10);
    return { from: now - n * 86400_000, to: now, consumed };
  }

  if (m[4] !== undefined) {
    // last N weeks
    const n = parseInt(m[4], 10);
    return { from: now - n * 7 * 86400_000, to: now, consumed };
  }

  if (m[5] !== undefined) {
    // last N months — use calendar subtraction
    const n = parseInt(m[5], 10);
    const d = new Date(now);
    d.setMonth(d.getMonth() - n);
    return { from: d.getTime(), to: now, consumed };
  }

  return null;
}
