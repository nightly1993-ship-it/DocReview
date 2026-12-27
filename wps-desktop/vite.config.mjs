// WPS 桌面加载项构建。使用工作区现有 Vite（随 vitest/wxt 安装），配置不从 'vite' 导入，
// 以免依赖未直接声明的包。目标 chrome104：WPS Mac 12.1 内置 CEF 为 Chromium 104。
//
// 各模式互不覆盖（--mode）：
//   默认（production）→ .output/wps-desktop-check        pnpm check 的编译检查，不影响 WPS 正在用的版本
//   release           → .output/wps-desktop/app          发布版侧栏（功能），装到 jsaddons/DocReviewDesktop-app
//   release-shell     → .output/wps-desktop/shell        发布版外壳（功能区与入口页），装到 jsaddons/DocReviewDesktop_1
//   dev               → .output/wps-desktop-dev          调试版（不压缩、带 sourcemap），3891 端口
// 发布版拆成两部分：WPS 校验加载项文件夹的内容，内容一变启动时就弹「已被修改，是否继续加载」。外壳不含
// 版本、构建时间和带哈希的文件名，只有功能区代码改了才会变；侧栏放在外壳旁的文件夹，由外壳按路径打开。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { APP_FOLDER } from './scripts/shared.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const fromRoot = (path) => fileURLToPath(new URL(path, import.meta.url));

const BOTH = ['index', 'taskpane'];
const MODES = {
  production: { name: 'check', outDir: '../.output/wps-desktop-check', pages: BOTH, tabLabel: '公文助手', idSuffix: '' },
  release: { name: 'release', outDir: '../.output/wps-desktop/app', pages: ['taskpane'] },
  'release-shell': {
    name: 'release', outDir: '../.output/wps-desktop/shell', pages: ['index'], shell: true,
    panePath: `../${APP_FOLDER}/taskpane.html`, tabLabel: '公文助手', idSuffix: '',
  },
  dev: { name: 'dev', outDir: '../.output/wps-desktop-dev', pages: BOTH, port: 3891, tabLabel: '公文助手 调试', idSuffix: 'Dev' },
};

function readJson(path) {
  return existsSync(fromRoot(path)) ? JSON.parse(readFileSync(fromRoot(path), 'utf8')) : null;
}

function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function buildInfo(modeName) {
  const baseline = readJson('./sync-baseline.json');
  return {
    desktopVersion: readJson('./version.json').version,
    extensionBaseline: baseline?.extensionVersion ?? null,
    baselineMarkedAt: baseline?.markedAt ?? null,
    gitHead: gitHead(),
    builtAt: new Date().toISOString(),
    mode: modeName,
  };
}

export default ({ mode }) => {
  const selected = MODES[mode];
  if (!selected) throw new Error(`未知的桌面版构建模式：${mode}（可用 production / release / release-shell / dev）`);
  const info = buildInfo(selected.name);
  const dev = selected.name === 'dev';
  const hasPane = selected.pages.includes('taskpane');
  const hasRibbon = selected.pages.includes('index');
  return {
    root,
    base: './',
    publicDir: false,
    clearScreen: false,
    define: {
      // 外壳不带构建信息（含构建时间），只带模式与侧栏路径。
      ...(selected.shell ? {} : { __DOCREVIEW_DESKTOP_BUILD__: JSON.stringify(info) }),
      __DOCREVIEW_DESKTOP_MODE__: JSON.stringify(selected.name),
      __DOCREVIEW_DESKTOP_PANE_PATH__: JSON.stringify(selected.panePath ?? 'taskpane.html'),
    },
    plugins: [{
      name: 'docreview-desktop-build-info',
      generateBundle() {
        if (hasPane) {
          this.emitFile({ type: 'asset', fileName: 'build-info.json', source: `${JSON.stringify(info, null, 2)}\n` });
          // 侧栏的更新检查用脚本标签读取（离线安装从本地文件加载，fetch 读不了本地文件），全局名见 src/update/update-check.ts。
          this.emitFile({ type: 'asset', fileName: 'build-info.js', source: `window.__DOCREVIEW_DESKTOP_SERVED_BUILD__ = ${JSON.stringify(info)};\n` });
          // 侧栏打包了 React/React-DOM（MIT），随包附许可文本；外壳不含 React，不受影响。
          this.emitFile({ type: 'asset', fileName: 'third-party/react-LICENSE.txt', source: readFileSync(fromRoot('../public/third-party/react-LICENSE.txt'), 'utf8') });
        }
        if (hasRibbon) {
          // 调试版与发布版可同时登记，选项卡名称和 id 按模式区分。
          const ribbon = readFileSync(fromRoot('./ribbon.xml'), 'utf8')
            .replaceAll('{{TAB_LABEL}}', selected.tabLabel)
            .replaceAll('{{ID_SUFFIX}}', selected.idSuffix);
          this.emitFile({ type: 'asset', fileName: 'ribbon.xml', source: ribbon });
          this.emitFile({ type: 'asset', fileName: 'images/assistant.svg', source: readFileSync(fromRoot('./assets/assistant.svg'), 'utf8') });
        }
      },
    }],
    build: {
      outDir: fromRoot(selected.outDir),
      emptyOutDir: true,
      target: 'chrome104',
      minify: !dev,
      sourcemap: dev,
      rollupOptions: {
        input: Object.fromEntries(selected.pages.map((page) => [page, fromRoot(`./${page}.html`)])),
        // 外壳文件名不带哈希，内容不变时整份外壳逐字节相同。
        ...(selected.shell ? { output: { entryFileNames: 'assets/[name].js', chunkFileNames: 'assets/[name].js', assetFileNames: 'assets/[name][extname]' } } : {}),
      },
    },
    preview: { host: '127.0.0.1', port: selected.port, strictPort: true },
  };
};
