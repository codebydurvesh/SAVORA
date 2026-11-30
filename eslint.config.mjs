import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const __dirname = dirname(fileURLToPath(import.meta.url));
const compat = new FlatCompat({ baseDirectory: __dirname });

const eslintConfig = [
  {
    ignores: [
      'node_modules/**',
      '.next/**',
      'out/**',
      'build/**',
      'next-env.d.ts',
      'backend/**',
      'frontend/**',
      'playwright-report/**',
      'test-results/**',
      'coverage/**',
    ],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      // Recipe / ingredient images come from arbitrary user-supplied URLs, so plain <img> is intentional.
      '@next/next/no-img-element': 'off',
    },
  },
];

export default eslintConfig;
