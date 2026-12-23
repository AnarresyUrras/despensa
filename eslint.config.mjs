import js from '@eslint/js';
import globals from 'globals';
import react from '@eslint-react/eslint-plugin';
import reactHooks from 'eslint-plugin-react-hooks';
import reactCompat from './scripts/eslint/react-compat.mjs';

export default [
  {
    ignores: ['dist', 'dist-e2e', 'dist-e2e-cloud', 'dist-e2e-v2', 'coverage', 'node_modules', 'public/ocr', 'public/paddle-ocr', 'playwright-report', 'test-results']
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,jsx,mjs}'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.serviceworker
      },
      parserOptions: {
        ecmaFeatures: { jsx: true }
      }
    },
    plugins: {
      '@eslint-react': react,
      'react-hooks': reactHooks,
      'react-compat': reactCompat
    },
    rules: {
      // Preserve the applicable legacy React checks.
      '@eslint-react/no-missing-component-display-name': 'error',
      '@eslint-react/no-missing-key': 'error',
      '@eslint-react/jsx-no-comment-textnodes': 'error',
      '@eslint-react/jsx-no-children-prop': 'error',
      '@eslint-react/dom-no-dangerously-set-innerhtml-with-children': 'error',
      '@eslint-react/dom-no-unsafe-target-blank': 'error',
      '@eslint-react/dom-no-unknown-property': 'error',

      // Legacy React APIs.
      '@eslint-react/no-direct-mutation-state': 'error',
      '@eslint-react/dom-no-find-dom-node': 'error',
      '@eslint-react/dom-no-render-return-value': 'error',
      '@eslint-react/dom-no-render': 'error',
      '@eslint-react/dom-no-hydrate': 'error',
      '@eslint-react/no-component-will-mount': 'error',
      '@eslint-react/no-component-will-receive-props': 'error',
      '@eslint-react/no-component-will-update': 'error',

      // Prefer function components. Error boundaries remain allowed.
      '@eslint-react/no-class-component': 'error',

      // Checks not provided directly by the replacement plugin.
      'react-compat/no-duplicate-jsx-props': 'error',
      'react-compat/no-string-refs': 'error',
      'react-compat/no-legacy-react-apis': 'error',
      'react-compat/require-render-return': 'error',

      'no-restricted-syntax': [
        'error',
        {
          selector: 'MemberExpression[object.type="ThisExpression"][property.name="isMounted"][computed=false]',
          message: 'Do not use the removed React isMounted API.'
        },
        {
          selector: 'MemberExpression[object.type="ThisExpression"][property.value="isMounted"][computed=true]',
          message: 'Do not use the removed React isMounted API.'
        }
      ],

      // Preserve the existing hook checks.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',

      // ESLint 10 tracks JSX references natively.
      'no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_'
        }
      ]
    }
  }
];
