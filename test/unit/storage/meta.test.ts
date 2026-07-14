import { describe, it, expect } from 'vitest';
import { meta, META_KEYS } from '../../../src/storage/meta.js';

describe('meta kv', () => {
  it('returns undefined for missing key', async () => {
    expect(await meta.get('nope')).toBeUndefined();
  });

  it('round-trips a value', async () => {
    await meta.set(META_KEYS.INSTALL_ID, 'abc123');
    expect(await meta.get<string>(META_KEYS.INSTALL_ID)).toBe('abc123');
  });

  it('overwrites existing key', async () => {
    await meta.set('k', 1);
    await meta.set('k', 2);
    expect(await meta.get<number>('k')).toBe(2);
  });
});
