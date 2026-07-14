import { describe, it, expect } from 'vitest';
import { isCrawlableUrl } from '../../../../src/indexer/producers/url-filter.js';

describe('isCrawlableUrl', () => {
  // --- Positive (crawlable) cases ---
  it('allows public HTTPS URLs', () => {
    expect(isCrawlableUrl('https://example.com/page')).toBe(true);
    expect(isCrawlableUrl('https://github.com/org/repo')).toBe(true);
    expect(isCrawlableUrl('http://example.org/')).toBe(true);
  });

  it('allows subdomains of public domains', () => {
    expect(isCrawlableUrl('https://www.example.com/')).toBe(true);
    expect(isCrawlableUrl('https://api.example.com/v1/data')).toBe(true);
  });

  // --- Scheme checks ---
  it('rejects ftp:// URLs', () => {
    expect(isCrawlableUrl('ftp://files.example.com/')).toBe(false);
  });

  it('rejects chrome-extension:// URLs', () => {
    expect(isCrawlableUrl('chrome-extension://abc123/page.html')).toBe(false);
  });

  it('rejects file:// URLs', () => {
    expect(isCrawlableUrl('file:///home/user/doc.html')).toBe(false);
  });

  // --- Malformed URLs ---
  it('returns false for malformed URLs', () => {
    expect(isCrawlableUrl('not-a-url')).toBe(false);
    expect(isCrawlableUrl('')).toBe(false);
    expect(isCrawlableUrl('://missing-scheme')).toBe(false);
  });

  // --- Private TLDs ---
  it('rejects hostname "localhost"', () => {
    expect(isCrawlableUrl('http://localhost/')).toBe(false);
    expect(isCrawlableUrl('http://localhost:8080/')).toBe(false);
  });

  it('rejects .local TLD', () => {
    expect(isCrawlableUrl('http://mydevice.local/')).toBe(false);
    expect(isCrawlableUrl('https://printer.local/setup')).toBe(false);
  });

  it('rejects .internal TLD', () => {
    expect(isCrawlableUrl('http://backend.internal/api')).toBe(false);
  });

  it('rejects .lan TLD', () => {
    expect(isCrawlableUrl('http://nas.lan/')).toBe(false);
  });

  it('rejects .corp TLD', () => {
    expect(isCrawlableUrl('https://intranet.corp/')).toBe(false);
  });

  it('rejects .home TLD', () => {
    expect(isCrawlableUrl('http://router.home/')).toBe(false);
  });

  it('rejects .localhost TLD', () => {
    expect(isCrawlableUrl('http://app.localhost/')).toBe(false);
  });

  // --- IPv4 private ranges ---
  it('rejects 10.0.0.0/8', () => {
    expect(isCrawlableUrl('http://10.0.0.1/')).toBe(false);
    expect(isCrawlableUrl('http://10.255.255.255/')).toBe(false);
  });

  it('rejects 172.16.0.0/12', () => {
    expect(isCrawlableUrl('http://172.16.0.1/')).toBe(false);
    expect(isCrawlableUrl('http://172.31.255.255/')).toBe(false);
    expect(isCrawlableUrl('http://172.15.0.1/')).toBe(true);  // just outside range
    expect(isCrawlableUrl('http://172.32.0.1/')).toBe(true);  // just outside range
  });

  it('rejects 192.168.0.0/16', () => {
    expect(isCrawlableUrl('http://192.168.1.1/')).toBe(false);
    expect(isCrawlableUrl('http://192.168.0.0/')).toBe(false);
  });

  it('rejects 127.0.0.0/8 (loopback)', () => {
    expect(isCrawlableUrl('http://127.0.0.1/')).toBe(false);
    expect(isCrawlableUrl('http://127.1.2.3/')).toBe(false);
  });

  it('rejects 169.254.0.0/16 (link-local)', () => {
    expect(isCrawlableUrl('http://169.254.1.1/')).toBe(false);
    expect(isCrawlableUrl('http://169.254.0.0/')).toBe(false);
  });

  it('rejects 0.0.0.0/8', () => {
    expect(isCrawlableUrl('http://0.0.0.1/')).toBe(false);
    expect(isCrawlableUrl('http://0.255.255.255/')).toBe(false);
  });

  it('allows public IPv4 addresses', () => {
    expect(isCrawlableUrl('http://8.8.8.8/')).toBe(true);
    expect(isCrawlableUrl('http://1.1.1.1/')).toBe(true);
  });

  // --- IPv6 special addresses ---
  it('rejects IPv6 loopback ::1', () => {
    expect(isCrawlableUrl('http://[::1]/')).toBe(false);
  });

  it('rejects IPv6 link-local fe80::/10', () => {
    expect(isCrawlableUrl('http://[fe80::1]/')).toBe(false);
    expect(isCrawlableUrl('http://[fe80::1%25eth0]/')).toBe(false);
  });

  it('rejects IPv6 unique-local fc00::/7', () => {
    expect(isCrawlableUrl('http://[fc00::1]/')).toBe(false);
    expect(isCrawlableUrl('http://[fd00::1]/')).toBe(false);
  });
});
