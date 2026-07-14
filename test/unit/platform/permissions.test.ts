import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    permissions: {
      contains: vi.fn(),
      request: vi.fn(),
      remove: vi.fn(),
    },
  },
}));

import { browser } from '../../../src/platform/index.js';
import { hasAllUrls, requestAllUrls, removeAllUrls } from '../../../src/platform/permissions.js';

describe('permissions wrapper', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('hasAllUrls', () => {
    it('returns true when browser.permissions.contains resolves true', async () => {
      vi.mocked(browser.permissions.contains).mockResolvedValue(true);
      expect(await hasAllUrls()).toBe(true);
      expect(vi.mocked(browser.permissions.contains)).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    });

    it('returns false when browser.permissions.contains resolves false', async () => {
      vi.mocked(browser.permissions.contains).mockResolvedValue(false);
      expect(await hasAllUrls()).toBe(false);
      expect(vi.mocked(browser.permissions.contains)).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    });
  });

  describe('requestAllUrls', () => {
    it('returns true and does not call request when already held', async () => {
      vi.mocked(browser.permissions.contains).mockResolvedValue(true);
      expect(await requestAllUrls()).toBe(true);
      expect(vi.mocked(browser.permissions.contains)).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
      expect(vi.mocked(browser.permissions.request)).not.toHaveBeenCalled();
    });

    it('calls request and returns its result when not already held', async () => {
      vi.mocked(browser.permissions.contains).mockResolvedValue(false);
      vi.mocked(browser.permissions.request).mockResolvedValue(true);
      expect(await requestAllUrls()).toBe(true);
      expect(vi.mocked(browser.permissions.contains)).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
      expect(vi.mocked(browser.permissions.request)).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    });

    it('returns false if request resolves to false (denied by user)', async () => {
      vi.mocked(browser.permissions.contains).mockResolvedValue(false);
      vi.mocked(browser.permissions.request).mockResolvedValue(false);
      expect(await requestAllUrls()).toBe(false);
      expect(vi.mocked(browser.permissions.request)).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    });

    it('returns false if request rejects (never throws)', async () => {
      vi.mocked(browser.permissions.contains).mockResolvedValue(false);
      vi.mocked(browser.permissions.request).mockRejectedValue(new Error('request failed'));
      expect(await requestAllUrls()).toBe(false);
      expect(vi.mocked(browser.permissions.request)).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    });
  });

  describe('removeAllUrls', () => {
    it('returns the result of browser.permissions.remove', async () => {
      vi.mocked(browser.permissions.remove).mockResolvedValue(true);
      expect(await removeAllUrls()).toBe(true);
      expect(vi.mocked(browser.permissions.remove)).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    });

    it('returns false when remove resolves to false', async () => {
      vi.mocked(browser.permissions.remove).mockResolvedValue(false);
      expect(await removeAllUrls()).toBe(false);
      expect(vi.mocked(browser.permissions.remove)).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    });
  });
});



