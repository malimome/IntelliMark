import { describe, it, expect } from 'vitest';
import { ESLint } from 'eslint';

const eslint = new ESLint({ overrideConfigFile: 'eslint.config.js' });

async function lintText(code: string, filePath: string) {
  const results = await eslint.lintText(code, { filePath });
  const messages = results[0]?.messages ?? [];
  return messages.map(m => ({ ruleId: m.ruleId, message: m.message }));
}

describe('platform boundary', () => {
  it('rejects webextension-polyfill imports outside src/platform/', async () => {
    const messages = await lintText(
      `import browser from 'webextension-polyfill';\nconsole.log(browser);\n`,
      'src/background/leak.ts'
    );
    expect(messages.some(m => m.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it('permits webextension-polyfill inside src/platform/', async () => {
    const messages = await lintText(
      `import browser from 'webextension-polyfill';\nconsole.log(browser);\n`,
      'src/platform/index.ts'
    );
    expect(messages.some(m => m.ruleId === 'no-restricted-imports')).toBe(false);
  });
});
