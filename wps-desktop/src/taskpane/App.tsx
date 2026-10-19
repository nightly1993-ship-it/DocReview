import { useState } from 'react';
import {
  getHostStatus,
  readActiveDocument,
  type DocumentReadErrorCode,
  type DocumentReadResult,
} from '../host/document-host';
import type { WpsRuntime } from '../host/wps-runtime';

const READ_ERROR_TEXT: Record<DocumentReadErrorCode, string> = {
  host_unavailable: '没有连接到 WPS，请在 WPS 里打开这个侧栏。',
  no_active_document: '没有打开的文档，请先打开一份文档。',
  read_failed: '读取文档失败，请稍后重试。',
};

export function App({ runtime }: { runtime: WpsRuntime | null }) {
  const host = getHostStatus(runtime);
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<DocumentReadResult | null>(null);

  const onRead = async () => {
    setReading(true);
    try {
      setResult(await readActiveDocument(runtime));
    } finally {
      setReading(false);
    }
  };

  return (
    <main className="pane">
      <h1>DocReview</h1>
      <p className="muted">
        {host.kind === 'ready' ? `WPS ${host.build}` : READ_ERROR_TEXT.host_unavailable}
      </p>
      <button type="button" onClick={onRead} disabled={reading || host.kind !== 'ready'}>
        {reading ? '正在读取…' : '读取当前文档'}
      </button>
      {result?.ok === true && (
        <p className="ok">
          已读取：{result.snapshot.paragraphCount} 段，{result.snapshot.characterCount} 字。
        </p>
      )}
      {result?.ok === false && <p className="error">{READ_ERROR_TEXT[result.code]}</p>}
      <p className="muted">桌面版工程骨架：暂不提供核稿和格式功能。</p>
    </main>
  );
}
