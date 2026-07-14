import { describe, it, expect } from 'vitest';
import { loadLex, saveLex } from '../../../src/storage/lex.js';

describe('loadLex / saveLex', () => {
  it('returns undefined when store is empty', async () => {
    expect(await loadLex()).toBeUndefined();
  });

  it('round-trips a Uint8Array', async () => {
    const original = new TextEncoder().encode('hello lex');
    await saveLex(original);
    const loaded = await loadLex();
    expect(loaded).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(loaded)).toBe('hello lex');
  });

  it('overwrites on second save', async () => {
    await saveLex(new TextEncoder().encode('first'));
    await saveLex(new TextEncoder().encode('second'));
    const loaded = await loadLex();
    expect(new TextDecoder().decode(loaded)).toBe('second');
  });
});
