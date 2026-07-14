export const STRIPPED_PARAM_PREFIXES = ['utm_'] as const;
export const STRIPPED_PARAMS = new Set([
  'fbclid', 'gclid', 'mc_eid', 'ref', 'ref_src', 'igshid',
]);

export class NotCanonicalizableError extends Error {
  constructor(url: string, cause?: unknown) {
    super(`cannot canonicalize: ${url}`);
    this.name = 'NotCanonicalizableError';
    if (cause) (this as { cause?: unknown }).cause = cause;
  }
}

export function canonicalize(url: string): { canonicalUrl: string; domain: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (err) {
    throw new NotCanonicalizableError(url, err);
  }
  parsed.hash = '';
  parsed.hostname = parsed.hostname.toLowerCase();

  for (const key of [...parsed.searchParams.keys()]) {
    const lower = key.toLowerCase();
    if (STRIPPED_PARAMS.has(lower)) parsed.searchParams.delete(key);
    else if (STRIPPED_PARAM_PREFIXES.some((p) => lower.startsWith(p))) parsed.searchParams.delete(key);
  }

  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  }

  let canonicalUrl = parsed.toString();
  if (parsed.search === '' && canonicalUrl.endsWith('?')) canonicalUrl = canonicalUrl.slice(0, -1);

  const domain = parsed.hostname.startsWith('www.')
    ? parsed.hostname.slice(4)
    : parsed.hostname;

  return { canonicalUrl, domain };
}
