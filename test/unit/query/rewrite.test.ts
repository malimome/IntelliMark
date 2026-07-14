import { describe, it, expect } from 'vitest';
import { rewriteQuery } from '../../../src/query/rewrite.js';

describe('rewriteQuery', () => {
  it('returns empty normalized for empty input', () => {
    expect(rewriteQuery('')).toEqual({ normalized: '' });
  });

  it('lowercases normalized output', () => {
    expect(rewriteQuery('Hello World')).toEqual({ normalized: 'hello world' });
  });

  it('strips leading and trailing whitespace', () => {
    expect(rewriteQuery('  hello world  ')).toEqual({ normalized: 'hello world' });
  });

  it('collapses multiple spaces to single space', () => {
    expect(rewriteQuery('hello   world   foo')).toEqual({ normalized: 'hello world foo' });
  });

  it('strips filler words as whole words only (case-insensitive)', () => {
    expect(rewriteQuery('the best of code')).toEqual({ normalized: 'best code' });
  });

  it('preserves filler word substrings inside non-filler words', () => {
    expect(rewriteQuery('android app')).toEqual({ normalized: 'android app' });
  });

  it('preserves quoted phrases verbatim with quotes', () => {
    expect(rewriteQuery('The "Best of Foo"')).toEqual({ normalized: '"best of foo"' });
  });

  it('preserves multiple quoted phrases', () => {
    expect(rewriteQuery('find "quick brown" and "lazy dog"')).toEqual({
      normalized: 'find "quick brown" "lazy dog"',
    });
  });

  it('preserves key:value tokens like site:example.com', () => {
    expect(rewriteQuery('site:example.com the best of code')).toEqual({
      normalized: 'site:example.com best code',
    });
  });

  it('preserves multiple key:value tokens', () => {
    expect(rewriteQuery('site:example.com tag:javascript in:readme')).toEqual({
      normalized: 'site:example.com tag:javascript in:readme',
    });
  });

  it('handles mixed quoted phrases and key:value tokens', () => {
    expect(rewriteQuery('site:example.com "the best" to find in:readme')).toEqual({
      normalized: 'site:example.com "the best" find in:readme',
    });
  });

  it('strips all common fillers', () => {
    expect(rewriteQuery('the a an of to for in on at is are and')).toEqual({
      normalized: '',
    });
  });

  it('returns expanded as undefined', () => {
    const result = rewriteQuery('hello world');
    expect(result.expanded).toBeUndefined();
  });

  it('handles complex real-world query', () => {
    expect(
      rewriteQuery('site:github.com "best practices" for typescript in:readme the a')
    ).toEqual({
      normalized: 'site:github.com "best practices" typescript in:readme',
      expanded: undefined,
    });
  });
});
