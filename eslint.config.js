// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

const restrictedForNonPlatform = {
  'no-restricted-imports': ['error', {
    paths: [
      { name: 'webextension-polyfill', message: 'Import browser APIs via src/platform only.' },
      { name: 'chrome', message: 'Import browser APIs via src/platform only.' },
      { name: 'browser', message: 'Import browser APIs via src/platform only.' }
    ]
  }]
};

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.webextensions, ...globals.node }
    }
  },
  {
    files: ['src/**/*.{ts,tsx,js}'],
    ignores: ['src/platform/**', 'src/indexer/content-script/**'],
    rules: restrictedForNonPlatform
  },
  {
    files: ['src/platform/**/*.{ts,tsx,js}'],
    rules: { /* platform is the boundary — restricted imports allowed here */ }
  },
  {
    files: ['src/indexer/content-script/**/*.{ts,tsx,js}'],
    rules: { /* content-scripts bundle polyfill directly — restricted imports allowed here */ }
  },
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'background.js', 'embedding.js', 'queue.js', 'utils.js', 'ui/**', 'docs/**'] }
);
