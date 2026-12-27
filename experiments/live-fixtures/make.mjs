// 生成样本数据：node experiments/live-fixtures/make.mjs [s1 s2 …]
// 输出 build/<id>.json（构建器输入）与 SAMPLES.md（样本说明、预埋问题、预期插件行为）。
import { writeFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compile } from './samples/common.mjs';

const root = dirname(fileURLToPath(import.meta.url));
await mkdir(join(root, 'build'), { recursive: true });
const files = (await readdir(join(root, 'samples'))).filter((f) => /^s\d+[a-z]?\.mjs$/u.test(f)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
const wanted = new Set(process.argv.slice(2));
const docs = [];
for (const file of files) {
  const sample = (await import(pathToFileURL(join(root, 'samples', file)).href)).default;
  const variants = Array.isArray(sample) ? sample : [sample];
  for (const s of variants) {
    const spec = compile(s);
    if (!wanted.size || wanted.has(s.id)) {
      await writeFile(join(root, 'build', `${s.id}.json`), JSON.stringify(spec));
      const chars = spec.expect.body.join('').length + spec.expect.cells.join('').length;
      console.log(`${s.id}: 正文段 ${spec.expect.body.length}，单元格段 ${spec.expect.cells.length}，表格 ${spec.expect.tables}，节 ${spec.expect.sections}，编号段 ${spec.expect.labels.filter(Boolean).length}，约 ${chars} 字，HTML ${spec.html.length} 字符`);
    }
    docs.push({ s, spec });
  }
}
const md = ['# 实测样本说明与预期结果', '', '由 `make.mjs` 根据 `samples/*.mjs` 生成；构建与复测方法见 README.md。样本内容全部虚构。', ''];
for (const { s, spec } of docs) {
  md.push(`## ${s.name}（${s.id}）`, '', s.description ?? '', '');
  md.push(`- 结构：正文段 ${spec.expect.body.length}，单元格段 ${spec.expect.cells.length}，表格 ${spec.expect.tables}，节 ${spec.expect.sections}，自动编号段 ${spec.expect.labels.filter(Boolean).length}；构建后修订${spec.track ? '开启' : '关闭'}。`, '');
  if (s.planted?.length) {
    md.push('| # | 位置 | 预埋问题 | 类型 | 预期插件行为 |', '|---|---|---|---|---|');
    s.planted.forEach((p, i) => md.push(`| ${i + 1} | ${p.where} | ${p.issue} | ${p.kind} | ${p.expect} |`));
    md.push('');
  } else md.push('预埋问题：无。', '');
  if (s.expected?.length) md.push('预期：', '', ...s.expected.map((e) => `- ${e}`), '');
}
await writeFile(join(root, 'SAMPLES.md'), md.join('\n'));
