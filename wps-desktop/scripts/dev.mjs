// 调试版：监听源码变化持续构建到 .output/wps-desktop-dev，并在 127.0.0.1:3891 提供服务。
// 与发布版（3890）互不影响；首次使用先 `desktop:register install --dev` 并重启 WPS，
// 功能区会多出「公文助手 调试」选项卡。改代码后在调试侧栏点「立即更新」。
import { runVite } from './shared.mjs';

// 先完整构建一次，预览服务启动时输出目录必须已存在。
const firstBuild = await runVite(['build', '--mode', 'dev']);
if (firstBuild !== 0) process.exit(firstBuild);

const children = [
  runVite(['build', '--watch', '--mode', 'dev'], { wait: false }),
  runVite(['preview', '--mode', 'dev'], { wait: false }),
];

function stopAll() {
  for (const child of children) child.kill('SIGTERM');
}

process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
for (const child of children) {
  child.on('exit', (code) => {
    stopAll();
    process.exitCode = code ?? 0;
  });
}
