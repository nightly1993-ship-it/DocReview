import { describe, expect, it } from 'vitest';

import { readBoundarySources, repoRootFromScript } from '../../scripts/desktop-boundary-gate.mjs';
import {
  classifySyncChanges,
  formatSyncReport,
  hashExtensionFiles,
  readSyncMap,
  validateSyncMap,
  type SyncMap,
} from '../../scripts/desktop-sync.mjs';

const syncMap: SyncMap = {
  capabilities: [
    { id: 'document-read', name: '读取当前文档正文', status: 'ported', extension: ['src/wps/wps-read.ts'], desktop: ['wps-desktop/src/host/document-host.ts'] },
    { id: 'text-write', name: '文本写入', status: 'planned', extension: ['src/wps/one-shot-write.ts', 'src/wps/gone.ts'], desktop: [] },
  ],
};

describe('scripts/desktop-sync', () => {
  it('hashes only extension sources, independent of commit state', () => {
    const hashes = hashExtensionFiles(new Map([
      ['src/a.ts', 'a'], ['entrypoints/b.ts', 'b'], ['wps-desktop/src/c.ts', 'c'],
    ]));
    expect(Object.keys(hashes)).toEqual(['entrypoints/b.ts', 'src/a.ts']);
    expect(hashes['src/a.ts']).toMatch(/^sha256:[0-9a-f]{64}$/u);
  });

  it('classifies changes since the baseline and reports stale mappings', () => {
    const result = classifySyncChanges({
      baselineFiles: {
        'src/wps/wps-read.ts': 'h1', 'src/document/normalizer.ts': 'h2', 'src/wps/one-shot-write.ts': 'h3',
        'src/ui/Sidebar.tsx': 'h4', 'src/review/old.ts': 'h5', 'src/same.ts': 'same',
      },
      currentFiles: {
        'src/wps/wps-read.ts': 'h1x', 'src/document/normalizer.ts': 'h2x', 'src/wps/one-shot-write.ts': 'h3x',
        'src/ui/Sidebar.tsx': 'h4x', 'src/document/new.ts': 'n', 'src/same.ts': 'same',
      },
      reached: new Set(['src/document/normalizer.ts', 'src/document/new.ts']),
      syncMap,
    });
    expect(result.changes).toEqual([
      { path: 'src/document/new.ts', change: 'added', category: 'shared', capability: null },
      { path: 'src/document/normalizer.ts', change: 'modified', category: 'shared', capability: null },
      { path: 'src/review/old.ts', change: 'removed', category: 'unused', capability: null },
      { path: 'src/ui/Sidebar.tsx', change: 'modified', category: 'unused', capability: null },
      { path: 'src/wps/one-shot-write.ts', change: 'modified', category: 'planned', capability: 'text-write' },
      { path: 'src/wps/wps-read.ts', change: 'modified', category: 'port', capability: 'document-read' },
    ]);
    expect(result.counts).toEqual({ port: 1, shared: 2, planned: 1, unused: 2 });
    expect(result.staleMappings).toEqual([{ capability: 'text-write', path: 'src/wps/gone.ts' }]);
  });

  it('formats a Chinese report with the port target and a conclusion', () => {
    const result = classifySyncChanges({
      baselineFiles: { 'src/wps/wps-read.ts': 'a' },
      currentFiles: { 'src/wps/wps-read.ts': 'b', 'src/wps/one-shot-write.ts': 'c' },
      reached: new Set(), syncMap,
    });
    const text = formatSyncReport(result, {
      baselineExtensionVersion: '2.1.63', baselineDesktopVersion: '0.1.0', markedAt: '2026-10-19',
      extensionVersion: '2.1.70', desktopVersion: '0.1.0',
    }, syncMap);
    expect(text).toContain('基线：网页版 2.1.63 / 桌面版 0.1.0（2026-10-19）');
    expect(text).toContain('- 修改 src/wps/wps-read.ts［读取当前文档正文］ → wps-desktop/src/host/document-host.ts');
    expect(text).toContain('src/wps/gone.ts');
    expect(text).toContain('desktop:sync-mark');
    const quiet = classifySyncChanges({ baselineFiles: {}, currentFiles: {}, reached: new Set(), syncMap: { capabilities: [] } });
    expect(formatSyncReport(quiet, { extensionVersion: '1', desktopVersion: '1' }, { capabilities: [] }))
      .toContain('没有影响桌面版的变化');
  });

  it('validates the desktop side of the sync map', () => {
    expect(validateSyncMap(syncMap, () => true)).toEqual([]);
    expect(validateSyncMap({
      capabilities: [
        { id: 'a', name: 'A', status: 'ported', extension: ['src/x.ts'], desktop: [] },
        { id: 'a', name: 'B', status: 'done' as 'ported', extension: [], desktop: ['src/elsewhere.ts'] },
      ],
    }, () => false)).toEqual([
      'a：已移植的能力必须写明桌面版文件',
      '重复或缺失的 id：a',
      'a：status 只能是 ported 或 planned',
      'a：extension 不能为空',
      'a：桌面版文件不存在 src/elsewhere.ts',
    ]);
  });

  it('keeps the repository sync map valid', () => {
    const map = readSyncMap(repoRootFromScript);
    const sources = readBoundarySources(repoRootFromScript);
    expect(validateSyncMap(map, (path) => sources.has(path))).toEqual([]);
    expect(map.capabilities.some((item) => item.status === 'ported')).toBe(true);
  });
});
