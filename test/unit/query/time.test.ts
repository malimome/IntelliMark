import { describe, it, expect } from 'vitest';
import { parseTimePhrase } from '../../../src/query/time.js';

// Fixed reference point: 2025-06-15T12:00:00.000Z (noon UTC)
const NOW = Date.UTC(2025, 5, 15, 12, 0, 0, 0); // ms since epoch

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

describe('parseTimePhrase', () => {
  it('returns null for empty string', () => {
    expect(parseTimePhrase('', NOW)).toBeNull();
  });

  it('returns null for unrecognised text', () => {
    expect(parseTimePhrase('hello world', NOW)).toBeNull();
  });

  // ── today ──────────────────────────────────────────────────────────────────
  it('matches "today" and sets from=startOfLocalDay(now), to=now', () => {
    const result = parseTimePhrase('today', NOW);
    expect(result).not.toBeNull();
    expect(result!.from).toBe(startOfLocalDay(NOW));
    expect(result!.to).toBe(NOW);
    expect(result!.consumed).toBe('today');
  });

  it('matches "today" inside a longer string', () => {
    const result = parseTimePhrase('show me today stuff', NOW);
    expect(result).not.toBeNull();
    expect(result!.consumed).toBe('today');
  });

  it('does NOT match "todayish" (word-boundary check)', () => {
    expect(parseTimePhrase('todayish', NOW)).toBeNull();
  });

  it('does NOT match "todayish" in a sentence', () => {
    expect(parseTimePhrase('something todayish else', NOW)).toBeNull();
  });

  // ── yesterday ──────────────────────────────────────────────────────────────
  it('matches "yesterday" and sets correct range', () => {
    const result = parseTimePhrase('yesterday', NOW);
    expect(result).not.toBeNull();
    const todayStart = startOfLocalDay(NOW);
    const yesterdayStart = startOfLocalDay(NOW - 24 * 3600 * 1000);
    expect(result!.from).toBe(yesterdayStart);
    expect(result!.to).toBe(todayStart);
    expect(result!.consumed).toBe('yesterday');
  });

  it('does NOT match "yesterdays" (word-boundary check)', () => {
    expect(parseTimePhrase('yesterdays', NOW)).toBeNull();
  });

  // ── last N days ────────────────────────────────────────────────────────────
  it('matches "last 1 day" with singular', () => {
    const result = parseTimePhrase('last 1 day', NOW);
    expect(result).not.toBeNull();
    expect(result!.from).toBe(NOW - 1 * 86400_000);
    expect(result!.to).toBe(NOW);
    expect(result!.consumed).toBe('last 1 day');
  });

  it('matches "last 7 days" with plural', () => {
    const result = parseTimePhrase('last 7 days', NOW);
    expect(result).not.toBeNull();
    expect(result!.from).toBe(NOW - 7 * 86400_000);
    expect(result!.to).toBe(NOW);
    expect(result!.consumed).toBe('last 7 days');
  });

  it('matches "last 999 days" (upper bound)', () => {
    const result = parseTimePhrase('last 999 days', NOW);
    expect(result).not.toBeNull();
    expect(result!.from).toBe(NOW - 999 * 86400_000);
  });

  it('does NOT match "last 0 days" (N must be 1-999)', () => {
    expect(parseTimePhrase('last 0 days', NOW)).toBeNull();
  });

  it('does NOT match "last 1000 days" (N exceeds 999)', () => {
    expect(parseTimePhrase('last 1000 days', NOW)).toBeNull();
  });

  // ── last N weeks ───────────────────────────────────────────────────────────
  it('matches "last 2 weeks"', () => {
    const result = parseTimePhrase('last 2 weeks', NOW);
    expect(result).not.toBeNull();
    expect(result!.from).toBe(NOW - 2 * 7 * 86400_000);
    expect(result!.to).toBe(NOW);
    expect(result!.consumed).toBe('last 2 weeks');
  });

  it('matches "last 1 week" (singular)', () => {
    const result = parseTimePhrase('last 1 week', NOW);
    expect(result).not.toBeNull();
    expect(result!.from).toBe(NOW - 1 * 7 * 86400_000);
    expect(result!.consumed).toBe('last 1 week');
  });

  // ── last N months ──────────────────────────────────────────────────────────
  it('matches "last 3 months"', () => {
    const result = parseTimePhrase('last 3 months', NOW);
    expect(result).not.toBeNull();
    const d = new Date(NOW);
    d.setMonth(d.getMonth() - 3);
    expect(result!.from).toBe(d.getTime());
    expect(result!.to).toBe(NOW);
    expect(result!.consumed).toBe('last 3 months');
  });

  it('matches "last 1 month" (singular)', () => {
    const result = parseTimePhrase('last 1 month', NOW);
    expect(result).not.toBeNull();
    const d = new Date(NOW);
    d.setMonth(d.getMonth() - 1);
    expect(result!.from).toBe(d.getTime());
    expect(result!.consumed).toBe('last 1 month');
  });

  // ── first match wins ───────────────────────────────────────────────────────
  it('returns the FIRST match in the string', () => {
    const result = parseTimePhrase('today and yesterday', NOW);
    expect(result).not.toBeNull();
    expect(result!.consumed).toBe('today');
  });

  // ── consumed is exact substring ────────────────────────────────────────────
  it('consumed matches the exact substring including spaces', () => {
    const text = 'found last 5 days results';
    const result = parseTimePhrase(text, NOW);
    expect(result).not.toBeNull();
    expect(text.includes(result!.consumed)).toBe(true);
    expect(result!.consumed).toBe('last 5 days');
  });

  // ── edge: N not an integer ─────────────────────────────────────────────────
  it('does NOT match "last 5.5 days"', () => {
    expect(parseTimePhrase('last 5.5 days', NOW)).toBeNull();
  });
});
