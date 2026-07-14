import { describe, it, expect } from 'vitest';
import { snippets, NotImplementedError } from '../../../src/storage/snippets.js';

describe('snippets skeleton', () => {
  it('getOrPut throws NotImplemented(Phase 3)', async () => {
    await expect(snippets.getOrPut('h', 'text')).rejects.toBeInstanceOf(NotImplementedError);
    await expect(snippets.getOrPut('h', 'text')).rejects.toMatchObject({ message: expect.stringContaining('Phase 3') });
  });

  it('getByHash returns undefined', async () => {
    expect(await snippets.getByHash('h')).toBeUndefined();
  });
});
