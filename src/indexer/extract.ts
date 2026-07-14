import { Readability } from '@mozilla/readability';

export interface Extracted {
  title: string | null;
  text: string;
  byline: string | null;
  siteName: string | null;
  lang: string | null;
  excerpt: string | null;
}

/**
 * Runs Readability on a cloned document; returns null if extraction fails or
 * article body is too short (< 200 chars).
 */
export function extractArticle(doc: Document): Extracted | null {
  try {
    const cloned = doc.cloneNode(true) as Document;
    const parsed = new Readability(cloned, { charThreshold: 200 }).parse();

    if (!parsed || !parsed.textContent || parsed.textContent.trim().length < 200) {
      return null;
    }

    const text = parsed.textContent.replace(/\s+/g, ' ').trim();

    return {
      title: parsed.title ?? null,
      text,
      byline: parsed.byline ?? null,
      siteName: parsed.siteName ?? null,
      lang: doc.documentElement.lang || null,
      excerpt: parsed.excerpt ?? null,
    };
  } catch {
    return null;
  }
}
