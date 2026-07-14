export type RewrittenQuery = { normalized: string; expanded?: string };

export function rewriteQuery(raw: string): RewrittenQuery {
  const fillers = new Set(['the', 'a', 'an', 'of', 'to', 'for', 'in', 'on', 'at', 'is', 'are', 'and']);

  const lower = raw.toLowerCase();
  const quotes: string[] = [];
  const tokens: string[] = [];

  // Extract quoted phrases
  let temp = lower.replace(/"[^"]*"/g, (match) => {
    quotes.push(match);
    return `__Q${quotes.length - 1}__`;
  });

  // Extract key:value tokens (site:, tag:, in:, etc.)
  temp = temp.replace(/[a-z]+:[^\s]+/g, (match) => {
    tokens.push(match);
    return `__T${tokens.length - 1}__`;
  });

  // Split into words, strip fillers (whole words only)
  const words = temp.split(/\s+/).filter((word) => {
    if (word.startsWith('__')) return true;
    if (word.length === 0) return false;
    return !fillers.has(word);
  });

  // Join and collapse remaining spaces
  let result = words.join(' ');

  // Restore quoted phrases
  for (let i = 0; i < quotes.length; i++) {
    result = result.replace(`__Q${i}__`, quotes[i]);
  }

  // Restore key:value tokens
  for (let i = 0; i < tokens.length; i++) {
    result = result.replace(`__T${i}__`, tokens[i]);
  }

  return { normalized: result, expanded: undefined };
}
