import { browser } from './index.js';

const ORIGINS = { origins: ['<all_urls>'] };

/**
 * Check if the <all_urls> host permission is currently granted.
 */
export async function hasAllUrls(): Promise<boolean> {
  return browser.permissions.contains(ORIGINS);
}

/**
 * Request the <all_urls> host permission from the user.
 *
 * IMPORTANT: Must be called from a user gesture (click, keyboard, etc.).
 * This is a Chromium requirement; see
 * https://developer.chrome.com/docs/extensions/reference/api/permissions#user-gestures
 *
 * @returns true if the permission is granted (or already held); false if denied.
 * Never throws.
 */
export async function requestAllUrls(): Promise<boolean> {
  // Check if already held to avoid unnecessary prompt.
  const hasPermission = await hasAllUrls();
  if (hasPermission) return true;

  // Request the permission. If it fails, return false instead of throwing.
  try {
    return await browser.permissions.request(ORIGINS);
  } catch {
    return false;
  }
}

/**
 * Remove the <all_urls> host permission.
 */
export async function removeAllUrls(): Promise<boolean> {
  return browser.permissions.remove(ORIGINS);
}
