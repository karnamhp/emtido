// @ts-check
import js from '@eslint/js';
import astro from 'eslint-plugin-astro';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Commission isolation, layer 3. affiliates/** may be imported ONLY by
 * src/components/OutboundCta.tsx. Everything else in src/** is blocked from
 * static imports, re-exports, dynamic import(), import.meta.glob(), require()
 * and new URL(..., import.meta.url) references to it.
 */
export const AFFILIATE_ALLOWED_FILE = 'src/components/OutboundCta.tsx';
const AFFILIATE_MSG = 'affiliates/** may only be imported by src/components/OutboundCta.tsx (see AGENTS.md: Commission isolation).';

/** @type {import('eslint').Linter.RulesRecord} */
export const affiliateBoundaryRules = {
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        {
          regex: '(^|[\\\\/])affiliates([\\\\/]|$)',
          message: AFFILIATE_MSG,
        },
      ],
    },
  ],
  'no-restricted-syntax': [
    'error',
    { selector: 'ImportExpression[source.type="Literal"][source.value=/affiliates/]', message: AFFILIATE_MSG },
    {
      selector: 'ImportExpression[source.type="TemplateLiteral"]',
      message: 'Dynamic import() with a template literal cannot be checked for affiliates/**; use a static string.',
    },
    {
      selector: 'ImportExpression:not([source.type="Literal"]):not([source.type="TemplateLiteral"])',
      message: 'Dynamic import() must use a static string so the affiliates/** boundary can be enforced.',
    },
    {
      selector: 'CallExpression[callee.object.type="MetaProperty"][callee.property.name=/^glob/] Literal[value=/affiliates/]',
      message: AFFILIATE_MSG,
    },
    {
      selector: 'CallExpression[callee.object.type="MetaProperty"][callee.property.name=/^glob/] TemplateLiteral',
      message: 'import.meta.glob() patterns must be static strings.',
    },
    {
      selector:
        'CallExpression[callee.object.type="MetaProperty"][callee.property.name=/^glob/] Literal[value=/^(\\.\\.\\/)*\\/?\\*\\*/]',
      message: 'import.meta.glob() patterns must not sweep from the repo root (could reach affiliates/**). Glob a data/us/** path.',
    },
    {
      selector: 'CallExpression[callee.object.type="MetaProperty"][callee.property.name=/^glob/] Literal[value=/^(\\.\\.\\/)+\\*/]',
      message: 'import.meta.glob() patterns must not sweep parent directories (could reach affiliates/**).',
    },
    { selector: 'CallExpression[callee.name="require"] Literal[value=/affiliates/]', message: AFFILIATE_MSG },
    { selector: 'NewExpression[callee.name="URL"] Literal[value=/affiliates/]', message: AFFILIATE_MSG },
  ],
};

export default tseslint.config(
  { ignores: ['dist/', '.astro/', 'node_modules/', 'coverage/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...astro.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx,js,jsx,mjs,astro}'],
    ignores: [AFFILIATE_ALLOWED_FILE],
    rules: affiliateBoundaryRules,
  },
);
