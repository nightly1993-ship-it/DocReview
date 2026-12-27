import eslint from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    '.output/**',
    '.wxt/**',
    'coverage/**',
    'node_modules/**',
    'experiments/wps-probe/**',
    // 开发用实测样本工具：注入浏览器执行的脚本与本机小工具，不属于产品代码。
    'experiments/live-fixtures/**',
    'docs/archive/**',
  ]),
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['scripts/**/*.mjs', '.claude/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
      },
    },
  },
  {
    // WPS 桌面版只能引用不含扩展 API 的共享模块；完整引用链由 tests/wps-desktop/boundary.test.ts 检查。
    files: ['wps-desktop/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [{ name: '#imports', message: '桌面版不得使用 WXT 自动导入。' }],
        patterns: [
          { group: ['wxt', 'wxt/*'], message: '桌面版不得引用 WXT。' },
          { group: ['**/src/wps/**', '**/entrypoints/**'], message: '桌面版不得引用网页扩展的 WPS 读写层或入口。' },
        ],
      }],
      'no-restricted-globals': ['error',
        { name: 'browser', message: '桌面版不得使用浏览器扩展 API。' },
        { name: 'chrome', message: '桌面版不得使用浏览器扩展 API。' },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'entrypoints/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{ group: ['**/wps-desktop/**'], message: '网页扩展不得引用 WPS 桌面版代码。' }],
      }],
    },
  },
  {
    files: ['wps-desktop/*.mjs', 'wps-desktop/scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        URL: 'readonly',
        fetch: 'readonly',
        AbortSignal: 'readonly',
      },
    },
  },
  {
    files: ['experiments/wps-desktop-addin/addin/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        window: 'readonly',
        document: 'readonly',
        fetch: 'readonly',
        performance: 'readonly',
        location: 'readonly',
        URL: 'readonly',
        wps: 'readonly',
      },
    },
  },
  {
    files: ['experiments/wps-desktop-addin/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        URL: 'readonly',
      },
    },
  },
  {
    files: ['experiments/local-gateway/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        URL: 'readonly',
        TextDecoder: 'readonly',
        TextEncoder: 'readonly',
      },
    },
  },
);
