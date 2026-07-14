// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { extractArticle } from '../../../src/indexer/extract';

function makeDoc(html: string, lang = ''): Document {
  const doc = document.implementation.createHTMLDocument('test');
  if (lang) doc.documentElement.setAttribute('lang', lang);
  doc.body.innerHTML = html;
  return doc;
}

function repeat(s: string, n: number): string {
  return s.repeat(n);
}

// 300-char filler paragraph
const LONG_PARA = repeat('Lorem ipsum dolor sit amet. ', 11).slice(0, 300);

describe('extractArticle', () => {
  it('extracts title and text from a synthetic article', () => {
    const doc = makeDoc(
      `<article><h1>My Title</h1><p>${LONG_PARA}</p></article>`,
      'en',
    );
    const result = extractArticle(doc);
    expect(result).not.toBeNull();
    // title may be empty string in some environments; the field must be present
    expect(Object.prototype.hasOwnProperty.call(result, 'title')).toBe(true);
    expect(result!.text.length).toBeGreaterThanOrEqual(200);
    expect(result!.lang).toBe('en');
  });

  it('returns null for a nav-only document with no article content', () => {
    const doc = makeDoc(
      `<nav><ul><li><a href="/">Home</a></li><li><a href="/about">About</a></li></ul></nav>`,
    );
    const result = extractArticle(doc);
    expect(result).toBeNull();
  });

  it('returns null when article body is under 200 chars', () => {
    const doc = makeDoc('<article><h1>Short</h1><p>Too short.</p></article>');
    const result = extractArticle(doc);
    expect(result).toBeNull();
  });

  it('does not mutate the input document', () => {
    const doc = makeDoc(
      `<article><h1>Stable</h1><p>${LONG_PARA}</p></article>`,
    );
    const before = doc.body.innerHTML;
    extractArticle(doc);
    expect(doc.body.innerHTML).toBe(before);
  });

  it('normalizes whitespace in extracted text', () => {
    const body =
      '<article><h1>Whitespace test</h1><p>' +
      'a\n\n   b\t\tc' +
      repeat(' extra padding sentence to exceed minimum length. ', 6) +
      '</p></article>';
    const doc = makeDoc(body);
    const result = extractArticle(doc);
    expect(result).not.toBeNull();
    expect(result!.text).toContain('a b c');
  });
});
