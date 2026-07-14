/**
 * Returns false if the URL is unsafe to crawl:
 *   - scheme not http/https
 *   - RFC1918 / loopback / link-local / unique-local IPv4 or IPv6
 *   - Private DNS TLDs (.local, .internal, .lan, .corp, .home, .localhost)
 *   - exact hostname "localhost"
 * Returns false on malformed URLs.
 */
export function isCrawlableUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  const { protocol, hostname } = parsed;

  if (protocol !== 'http:' && protocol !== 'https:') return false;

  const host = hostname.toLowerCase();

  if (host === 'localhost') return false;

  const PRIVATE_TLDS = ['.local', '.internal', '.lan', '.corp', '.home', '.localhost'];
  for (const tld of PRIVATE_TLDS) {
    if (host.endsWith(tld)) return false;
  }

  // IPv6: loopback (::1), link-local (fe80::/10), unique-local (fc00::/7)
  // URL.hostname keeps brackets for IPv6: "[::1]", "[fe80::1]", etc.
  if (host === '[::1]') return false;
  if (/^\[fe[89ab][0-9a-f]/i.test(host)) return false;  // fe80::/10
  if (/^\[f[cd][0-9a-f]{2}/i.test(host)) return false;  // fc00::/7

  // IPv4 private / reserved ranges
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) {
    const parts = host.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10) return false;                         // 10.0.0.0/8
    if (a === 172 && b >= 16 && b <= 31) return false;  // 172.16.0.0/12
    if (a === 192 && b === 168) return false;            // 192.168.0.0/16
    if (a === 127) return false;                         // 127.0.0.0/8
    if (a === 169 && b === 254) return false;            // 169.254.0.0/16
    if (a === 0) return false;                           // 0.0.0.0/8
  }

  return true;
}
