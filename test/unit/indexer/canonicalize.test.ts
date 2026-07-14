import { describe, it, expect } from 'vitest';
import { canonicalize } from '../../../src/indexer/canonicalize.js';

describe('canonicalize', () => {
  it('lowercases the host', () => {
    expect(canonicalize('https://Example.COM/Path').canonicalUrl).toBe('https://example.com/Path');
  });

  it('drops the fragment', () => {
    expect(canonicalize('https://example.com/a#section').canonicalUrl).toBe('https://example.com/a');
  });

  it('drops a trailing slash from path', () => {
    expect(canonicalize('https://example.com/a/').canonicalUrl).toBe('https://example.com/a');
  });

  it('keeps root slash', () => {
    expect(canonicalize('https://example.com/').canonicalUrl).toBe('https://example.com/');
  });

  it('strips tracking params', () => {
    const input = 'https://example.com/x?utm_source=a&utm_medium=b&fbclid=c&gclid=d&mc_eid=e&ref=f&ref_src=g&igshid=h&keep=1';
    expect(canonicalize(input).canonicalUrl).toBe('https://example.com/x?keep=1');
  });

  it('strips all params when only tracking present', () => {
    expect(canonicalize('https://example.com/x?utm_source=a').canonicalUrl).toBe('https://example.com/x');
  });

  it('preserves punycode/IDN host as-is', () => {
    const out = canonicalize('https://xn--e1afmkfd.xn--p1ai/');
    expect(out.domain).toBe('xn--e1afmkfd.xn--p1ai');
  });

  it('returns domain (host without www)', () => {
    expect(canonicalize('https://www.example.com/a').domain).toBe('example.com');
    expect(canonicalize('https://example.com/a').domain).toBe('example.com');
    expect(canonicalize('https://sub.example.com/a').domain).toBe('sub.example.com');
  });

  it('preserves query key order for non-stripped params', () => {
    expect(canonicalize('https://example.com/?b=2&a=1').canonicalUrl).toBe('https://example.com/?b=2&a=1');
  });
});
