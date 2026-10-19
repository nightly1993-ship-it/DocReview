// WPS 桌面加载项构建。使用工作区现有 Vite（随 vitest/wxt 安装），配置不从 'vite' 导入，
// 以免依赖未直接声明的包。目标 chrome104：WPS Mac 12.1 内置 CEF 为 Chromium 104。
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

export default {
  root,
  base: './',
  publicDir: 'public',
  build: {
    outDir: fileURLToPath(new URL('../.output/wps-desktop', import.meta.url)),
    emptyOutDir: true,
    target: 'chrome104',
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        taskpane: fileURLToPath(new URL('./taskpane.html', import.meta.url)),
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 3890,
    strictPort: true,
  },
};
