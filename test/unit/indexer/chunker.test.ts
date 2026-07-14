import { describe, it, expect } from 'vitest';
import { chunkText } from '../../../src/indexer/chunker.js';

describe('chunkText', () => {
  it('empty string → []', () => {
    expect(chunkText('')).toEqual([]);
  });

  it('text shorter than size → single chunk', () => {
    const text = 'Hello, world!';
    const result = chunkText(text);
    expect(result).toHaveLength(1);
    expect(result[0].index).toBe(0);
    expect(result[0].start).toBe(0);
    expect(result[0].end).toBe(text.length);
    expect(result[0].text).toBe(text);
  });

  it('splits on sentence boundary within slack window', () => {
    // Build text: 1800 chars of 'a', then '. ', then filler to push past 2000 total
    const prefix = 'a'.repeat(1850);
    const suffix = 'b'.repeat(500);
    const text = prefix + '. ' + suffix;
    // sentence boundary is at index 1850 (the '.'), cut after = 1851
    // That's within [2000-200, 2000+200] = [1800, 2200] window

    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(1);
    const c0 = chunks[0];
    // Last char of chunk 0 should be the '.' (index 1850), so c0.end === 1851
    expect(text[c0.end - 1]).toBe('.');
    // Chunk 1 should start with overlap into the '. b...' region
    expect(chunks[1].start).toBeLessThan(c0.end);
  });

  it('two consecutive chunks share ≥ 100 chars of overlap', () => {
    const text = 'x'.repeat(5000);
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(1);
    const c0 = chunks[0];
    const c1 = chunks[1];
    const shared = c0.end - c1.start;
    expect(shared).toBeGreaterThanOrEqual(100);
  });

  it('hard-cuts when no punctuation present (3000-char text)', () => {
    const text = 'a'.repeat(3000);
    const chunks = chunkText(text);
    expect(chunks[0].start).toBe(0);
    expect(chunks[0].end).toBe(2000);
    // Second chunk starts at 2000 - 200 = 1800
    expect(chunks[1].start).toBe(1800);
    expect(chunks[chunks.length - 1].end).toBe(3000);
  });

  it('progress guarantee: terminates and covers full text', () => {
    const text = 'a'.repeat(10000);
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[chunks.length - 1].end).toBe(text.length);
    // Indices are sequential
    chunks.forEach((c, i) => expect(c.index).toBe(i));
  });

  it('custom opts override defaults', () => {
    const text = 'b'.repeat(250);
    const chunks = chunkText(text, { size: 100, overlap: 10 });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].start).toBe(0);
    expect(chunks[0].end).toBe(100);
    expect(chunks[1].start).toBe(90); // 100 - 10
    expect(chunks[chunks.length - 1].end).toBe(text.length);
  });
});
