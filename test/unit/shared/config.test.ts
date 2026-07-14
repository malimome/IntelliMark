import { describe, it, expect } from 'vitest';
import { CONFIG } from '../../../src/shared/config.js';

describe('CONFIG', () => {
  it('is frozen', () => {
    expect(Object.isFrozen(CONFIG)).toBe(true);
  });

  it('exposes a BROWSER field', () => {
    expect(['chromium', 'firefox', 'unknown']).toContain(CONFIG.BROWSER);
  });
});
