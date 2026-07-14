import { describe, it, expect } from 'vitest';
import { parseFilters } from '../../../src/query/filters.js';

// Fixed reference point: 2025-06-15T12:00:00.000Z (noon UTC)
const NOW = Date.UTC(2025, 5, 15, 12, 0, 0, 0);

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

describe('parseFilters', () => {
  // ── empty / plain text ────────────────────────────────────────────────────
  it('empty string → empty text, no filters', () => {
    expect(parseFilters('', NOW)).toEqual({ text: '' });
  });

  it('plain words → all in text', () => {
    expect(parseFilters('hello world', NOW)).toEqual({ text: 'hello world' });
  });

  // ── quoted phrases stay in text ───────────────────────────────────────────
  it('quoted phrase stays verbatim in text', () => {
    const r = parseFilters('"best practices" typescript', NOW);
    expect(r.text).toBe('"best practices" typescript');
    expect(r.site).toBeUndefined();
  });

  // ── site: ─────────────────────────────────────────────────────────────────
  it('site: extracts domain', () => {
    const r = parseFilters('site:example.com hello', NOW);
    expect(r.site).toEqual(['example.com']);
    expect(r.text).toBe('hello');
  });

  it('site: lowercases domain', () => {
    const r = parseFilters('site:Example.COM hello', NOW);
    expect(r.site).toEqual(['example.com']);
    expect(r.text).toBe('hello');
  });

  it('site: with subdomain kept as-is', () => {
    const r = parseFilters('site:sub.foo.com', NOW);
    expect(r.site).toEqual(['sub.foo.com']);
    expect(r.text).toBe('');
  });

  it('multiple site: tokens union', () => {
    const r = parseFilters('site:a.com site:b.org query', NOW);
    expect(r.site).toEqual(['a.com', 'b.org']);
    expect(r.text).toBe('query');
  });

  it('malformed site: value leaves token in text', () => {
    const r = parseFilters('site: something', NOW);
    // "site:" with no value after (split on whitespace) — site: has empty value
    // Actually "site:" as a whole token with no value — depends on parsing
    // per spec: if new URL('http://' + raw) fails → leave in text
    expect(r.site).toBeUndefined();
  });

  it('site: with truly invalid host leaves token in text', () => {
    // A value that new URL() would fail on
    const r = parseFilters('site:not_a_valid_host!!', NOW);
    expect(r.site).toBeUndefined();
    expect(r.text).toContain('site:not_a_valid_host!!');
  });

  // ── in: ───────────────────────────────────────────────────────────────────
  it('in: extracts folder lowercased', () => {
    const r = parseFilters('in:Work/Projects hello', NOW);
    expect(r.folder).toEqual(['work/projects']);
    expect(r.text).toBe('hello');
  });

  it('multiple in: unions', () => {
    const r = parseFilters('in:folder1 in:Folder2', NOW);
    expect(r.folder).toEqual(['folder1', 'folder2']);
    expect(r.text).toBe('');
  });

  // ── tag: ─────────────────────────────────────────────────────────────────
  it('tag: extracts tag lowercased', () => {
    const r = parseFilters('tag:TypeScript hello', NOW);
    expect(r.tags).toEqual(['typescript']);
    expect(r.text).toBe('hello');
  });

  it('multiple tag: unions', () => {
    const r = parseFilters('tag:js tag:ts', NOW);
    expect(r.tags).toEqual(['js', 'ts']);
    expect(r.text).toBe('');
  });

  // ── @sources ─────────────────────────────────────────────────────────────
  it('@bookmarks adds bookmark to sources', () => {
    const r = parseFilters('@bookmarks', NOW);
    expect(r.sources).toEqual(['bookmark']);
    expect(r.text).toBe('');
  });

  it('@tabs adds tab to sources', () => {
    const r = parseFilters('@tabs query', NOW);
    expect(r.sources).toEqual(['tab']);
    expect(r.text).toBe('query');
  });

  it('@history adds history to sources', () => {
    const r = parseFilters('@history', NOW);
    expect(r.sources).toEqual(['history']);
  });

  it('multiple @sources deduped', () => {
    const r = parseFilters('@tabs @bookmarks @tabs @history', NOW);
    expect(r.sources).toHaveLength(3);
    expect(r.sources).toContain('tab');
    expect(r.sources).toContain('bookmark');
    expect(r.sources).toContain('history');
  });

  // ── before:/after: ────────────────────────────────────────────────────────
  it('before:YYYY-MM-DD sets end-of-day UTC', () => {
    const r = parseFilters('before:2025-01-15', NOW);
    expect(r.before).toBe(Date.UTC(2025, 0, 15, 23, 59, 59, 999));
    expect(r.text).toBe('');
  });

  it('after:YYYY-MM-DD sets start-of-day UTC', () => {
    const r = parseFilters('after:2025-01-15', NOW);
    expect(r.after).toBe(Date.UTC(2025, 0, 15, 0, 0, 0, 0));
    expect(r.text).toBe('');
  });

  it('malformed before: leaves token in text', () => {
    const r = parseFilters('before:not-a-date', NOW);
    expect(r.before).toBeUndefined();
    expect(r.text).toContain('before:not-a-date');
  });

  it('malformed after: leaves token in text', () => {
    const r = parseFilters('after:2025/01/15', NOW);
    expect(r.after).toBeUndefined();
    expect(r.text).toContain('after:2025/01/15');
  });

  // ── NL time phrases ────────────────────────────────────────────────────────
  it('today sets after=startOfLocalDay, before=now, timePhrase="today"', () => {
    const r = parseFilters('today', NOW);
    expect(r.after).toBe(startOfLocalDay(NOW));
    expect(r.before).toBe(NOW);
    expect(r.timePhrase).toBe('today');
    expect(r.text).toBe('');
  });

  it('yesterday sets correct range and strips from text', () => {
    const r = parseFilters('my notes yesterday', NOW);
    const todayStart = startOfLocalDay(NOW);
    const yesterdayStart = startOfLocalDay(NOW - 24 * 3600 * 1000);
    expect(r.after).toBe(yesterdayStart);
    expect(r.before).toBe(todayStart);
    expect(r.timePhrase).toBe('yesterday');
    expect(r.text).toBe('my notes');
  });

  it('last N days strips and sets range', () => {
    const r = parseFilters('last 7 days typescript', NOW);
    expect(r.after).toBe(NOW - 7 * 86400_000);
    expect(r.before).toBe(NOW);
    expect(r.timePhrase).toBe('last 7 days');
    expect(r.text).toBe('typescript');
  });

  // ── NL time + explicit before:/after: narrow ──────────────────────────────
  it('explicit before: narrows NL time range (takes min)', () => {
    // today range: startOfLocalDay → NOW
    // before:2025-06-14 = end of 2025-06-14 UTC < NOW
    const explicitBefore = Date.UTC(2025, 5, 14, 23, 59, 59, 999);
    const r = parseFilters('before:2025-06-14 today', NOW);
    // min(explicitBefore, NOW) = explicitBefore (since explicitBefore < NOW)
    expect(r.before).toBe(explicitBefore);
    expect(r.after).toBe(startOfLocalDay(NOW));
    expect(r.timePhrase).toBe('today');
  });

  it('explicit after: narrows NL time range (takes max)', () => {
    // today range: startOfLocalDay → NOW
    // after:2025-06-15 = start of 2025-06-15 UTC
    const explicitAfter = Date.UTC(2025, 5, 15, 0, 0, 0, 0);
    const todayStart = startOfLocalDay(NOW);
    const r = parseFilters('after:2025-06-15 today', NOW);
    // max(explicitAfter, todayStart)
    expect(r.after).toBe(Math.max(explicitAfter, todayStart));
    expect(r.before).toBe(NOW);
  });

  // ── combined filters ───────────────────────────────────────────────────────
  it('combines site: + tag: + text', () => {
    const r = parseFilters('site:github.com tag:typescript best practices', NOW);
    expect(r.site).toEqual(['github.com']);
    expect(r.tags).toEqual(['typescript']);
    expect(r.text).toBe('best practices');
  });

  it('all filter kinds together', () => {
    const r = parseFilters(
      'site:github.com in:readme tag:ts @bookmarks before:2025-06-01 after:2025-01-01 react hooks',
      NOW,
    );
    expect(r.site).toEqual(['github.com']);
    expect(r.folder).toEqual(['readme']);
    expect(r.tags).toEqual(['ts']);
    expect(r.sources).toEqual(['bookmark']);
    expect(r.before).toBe(Date.UTC(2025, 5, 1, 23, 59, 59, 999));
    expect(r.after).toBe(Date.UTC(2025, 0, 1, 0, 0, 0, 0));
    expect(r.text).toBe('react hooks');
  });

  // ── unknown tokens stay in text ────────────────────────────────────────────
  it('unknown key:value token stays in text', () => {
    const r = parseFilters('foo:bar hello', NOW);
    expect(r.text).toBe('foo:bar hello');
  });

  it('text tokens preserved in original order', () => {
    const r = parseFilters('alpha site:x.com beta tag:js gamma', NOW);
    expect(r.text).toBe('alpha beta gamma');
    expect(r.site).toEqual(['x.com']);
    expect(r.tags).toEqual(['js']);
  });

  // ── now defaults to Date.now() ─────────────────────────────────────────────
  it('works without explicit now', () => {
    const before = Date.now();
    const r = parseFilters('today');
    const after = Date.now();
    // to should be between before and after
    expect(r.before).toBeGreaterThanOrEqual(before);
    expect(r.before).toBeLessThanOrEqual(after);
    expect(r.timePhrase).toBe('today');
  });

  // ── Fix I1: quoted tokens opaque to NL time scan ──────────────────────────
  it('quoted phrase containing time words is not consumed by NL time scan', () => {
    const r = parseFilters('"last 7 days rocks" react', NOW);
    expect(r.text).toContain('"last 7 days rocks"');
    expect(r.text).toContain('react');
    expect(r.before).toBeUndefined();
    expect(r.after).toBeUndefined();
    expect(r.timePhrase).toBeUndefined();
  });

  // ── Fix II1: interleaved quoted token must block NL time phrase match ──────
  it('interleaved quoted token prevents time phrase: last "foo" 7 days react leaves text intact', () => {
    const r = parseFilters('last "foo" 7 days react', NOW);
    expect(r.text).toBe('last "foo" 7 days react');
    expect(r.before).toBeUndefined();
    expect(r.after).toBeUndefined();
    expect(r.timePhrase).toBeUndefined();
  });

  it('leading quoted token still allows subsequent time phrase: "foo" last 7 days react', () => {
    const r = parseFilters('"foo" last 7 days react', NOW);
    expect(r.text).toContain('"foo"');
    expect(r.text).toContain('react');
    expect(r.before).toBe(NOW);
    expect(r.after).toBe(NOW - 7 * 86400_000);
    expect(r.timePhrase).toBe('last 7 days');
  });

  // ── Fix I2: single-label host (localhost) accepted by site: ───────────────
  it('site:localhost is accepted as a single-label host', () => {
    const r = parseFilters('site:localhost react', NOW);
    expect(r.site).toEqual(['localhost']);
    expect(r.text).toBe('react');
  });

  // ── Fix M3: calendar-overflow date rejected ────────────────────────────────
  it('calendar-overflow date before:2025-02-30 leaves token in text', () => {
    const r = parseFilters('before:2025-02-30 react', NOW);
    expect(r.before).toBeUndefined();
    expect(r.text).toContain('before:2025-02-30');
  });
});
