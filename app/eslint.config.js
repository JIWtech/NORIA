// Lint mínimo: só o que aponta erro de código. Estilo e formatação ficam de fora.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

const errosDeCodigo = {
  ...js.configs.recommended.rules,
  // Sem o plugin do React, componente usado só em JSX aparece como variável sem uso.
  'no-unused-vars': 'off',
  'no-empty': ['error', { allowEmptyCatch: true }],
  // Preferência de escrita, não erro.
  'no-useless-assignment': 'off',
  'preserve-caught-error': 'off',
  'no-regex-spaces': 'off',
};

export default [
  { ignores: ['dist/**', 'public/**'] },
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: { globals: globals.browser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { 'react-hooks': reactHooks },
    rules: { ...errosDeCodigo, 'react-hooks/rules-of-hooks': 'error' },
  },
  {
    files: ['tests/**/*.js', '*.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser }, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: errosDeCodigo,
  },
];
