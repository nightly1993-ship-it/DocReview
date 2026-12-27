import { useEffect, useState } from 'react';
import { savedPaneWidth } from '../addin/pane-width';
import { versionLabel, type DesktopBuildInfo } from '../build-info';
import { copyText } from '../debug/clipboard';
import type { DesktopDebugApi } from '../debug/debug-api';
import type { DiagnosticsLog } from '../debug/diagnostics';
import type { NumberFontWriteProbeResult, NumberingConvertProbeResult, NumberingProbeResult, RunProbeResult } from '../debug/run-probe';
import { summarizeSelfTest, type SelfTestDocumentResult } from '../debug/self-test';

export interface DevPanelProps {
  build: DesktopBuildInfo;
  host: string;
  log: DiagnosticsLog;
  debug: DesktopDebugApi;
  /** Test-only mock review switch (docreview-test-* documents only). */
  mock: { active(): boolean; set(on: boolean): boolean };
  selfTest: (onProgress: (done: number, total: number) => void) => Promise<readonly SelfTestDocumentResult[]>;
  runProbe: () => RunProbeResult;
  numberingProbe: () => NumberingProbeResult;
  numberFontWriteProbe: () => NumberFontWriteProbeResult;
  numberingConvertProbe: () => NumberingConvertProbeResult;
  revisionProbe: () => unknown;
  onClose: () => void;
}

/**
 * Developer options: diagnostics and test tools for the synthetic corpus. Not part of the user
 * interface; shown only in the dev build or after tapping the version line five times.
 */
export function DevPanel(props: DevPanelProps) {
  const { log, debug } = props;
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [diagnosticsText, setDiagnosticsText] = useState('');
  const [mockOn, setMockOn] = useState(props.mock.active());
  const [mockRefused, setMockRefused] = useState(false);
  const [output, setOutput] = useState('');
  const [detail, setDetail] = useState('');
  const show = (value: unknown) => { setDetail(''); setOutput(JSON.stringify(value, null, 2)); };
  const [width, setWidth] = useState(() => ({ now: window.innerWidth, saved: savedPaneWidth() }));
  useEffect(() => {
    // Saved width lands 600 ms after a resize (pane-size.ts); read both a little later.
    let timer: number | undefined;
    const onResize = () => { window.clearTimeout(timer); timer = window.setTimeout(() => setWidth({ now: window.innerWidth, saved: savedPaneWidth() }), 900); };
    window.addEventListener('resize', onResize);
    return () => { window.clearTimeout(timer); window.removeEventListener('resize', onResize); };
  }, []);

  const runSelfTest = async () => {
    setOutput('正在运行模拟测试…');
    setDetail('');
    const results = await props.selfTest((done, total) => setOutput(`正在运行模拟测试…（${done}/${total}）`));
    log.record({ type: 'self_test', documents: results.length,
      verified: results.reduce((sum, item) => sum + (item.accepts?.verified ?? 0), 0),
      locked: results.some((item) => item.accepts?.locked === true) });
    setOutput(results.length === 0 ? '没有打开的 docreview-test- 测试文档。' : summarizeSelfTest(results));
    setDetail(results.length === 0 ? '' : JSON.stringify(results, null, 2));
  };
  const onCopy = async () => {
    const copied = await copyText(debug.diagnostics());
    log.record({ type: 'diagnostics_copied', ok: copied });
    setCopyStatus(copied ? 'copied' : 'failed');
  };

  return (
    <section className="dev" aria-label="开发者选项">
      <div className="dev-head">
        <strong>开发者选项</strong>
        <button type="button" className="btn btn-text btn-small" onClick={props.onClose}>收起</button>
      </div>
      <p className="dev-line">{versionLabel(props.build)} · {props.host}</p>
      <p className="dev-line">侧栏宽度 {width.now}px · 已记住 {width.saved === null ? '无' : `${width.saved}px`}</p>
      <div className="dev-actions">
        <button type="button" className="btn btn-small" onClick={() => { void onCopy(); }}>复制诊断信息</button>
        {copyStatus === 'copied' && <span className="dev-ok">已复制</span>}
        {copyStatus === 'failed' && <span className="dev-error">复制失败，请展开下方诊断信息</span>}
      </div>
      <details onToggle={(event) => { if ((event.target as HTMLDetailsElement).open) setDiagnosticsText(debug.diagnostics()); }}>
        <summary>诊断信息</summary>
        <pre className="dev-pre">{diagnosticsText}</pre>
      </details>
      <label className="dev-check">
        <input
          type="checkbox"
          checked={mockOn}
          onChange={(event) => {
            const next = props.mock.set(event.target.checked);
            setMockOn(next);
            setMockRefused(event.target.checked && !next);
          }}
        />
        模拟核稿（不调用模型，仅对 docreview-test- 文档生效）
      </label>
      {mockRefused && <p className="dev-error">当前文档不是测试文档，未开启。</p>}
      <div className="dev-tools">
        <button type="button" className="btn btn-text btn-small" onClick={() => { void runSelfTest(); }}>运行模拟测试（会修改测试文档）</button>
        <button type="button" className="btn btn-text btn-small" onClick={() => show(props.runProbe())}>逐字探针</button>
        <button type="button" className="btn btn-text btn-small" onClick={() => show(props.numberingProbe())}>编号探针</button>
        <button type="button" className="btn btn-text btn-small" onClick={() => show(props.numberFontWriteProbe())}>编号写入探针（会修改测试文档）</button>
        <button type="button" className="btn btn-text btn-small" onClick={() => show(props.numberingConvertProbe())}>编号转换探针（会修改测试文档）</button>
        <button type="button" className="btn btn-text btn-small" onClick={() => show(props.revisionProbe())}>修订探针（会修改测试文档）</button>
      </div>
      {output && <pre className="dev-pre dev-pre-full" data-testid="self-test">{output}</pre>}
      {detail && (
        <details>
          <summary>详细结果</summary>
          <pre className="dev-pre">{detail}</pre>
        </details>
      )}
    </section>
  );
}
