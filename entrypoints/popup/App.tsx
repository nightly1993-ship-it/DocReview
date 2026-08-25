import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';

import {
  createKeyStore,
  maskKey,
  type LocalStorageAdapter,
} from '../../src/review/key-store';
import {
  THINKING_LEVELS,
  THINKING_LEVEL_LABELS,
  createThinkingStore,
  isThinkingLevel,
  type ThinkingLevel,
} from '../../src/review/thinking';

const storageAdapter: LocalStorageAdapter = {
  get: (key) => browser.storage.local.get(key),
  set: (values) => browser.storage.local.set(values),
  remove: (key) => browser.storage.local.remove(key),
};

const keyStore = createKeyStore(storageAdapter);
const thinkingStore = createThinkingStore(storageAdapter);

export function App() {
  const [keyInput, setKeyInput] = useState('');
  const [savedMasked, setSavedMasked] = useState<string | null>(null);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>('none');
  const [status, setStatus] = useState<string>('');

  async function refreshMaskedKey(): Promise<void> {
    const key = await keyStore.getKey();
    setSavedMasked(key === null ? null : maskKey(key));
  }

  useEffect(() => {
    void refreshMaskedKey();
    void thinkingStore.getLevel().then(setThinkingLevel);
  }, []);

  async function saveKey(): Promise<void> {
    const trimmed = keyInput.trim();
    if (trimmed.length === 0) {
      setStatus('请输入 DeepSeek API Key。');
      return;
    }
    await keyStore.setKey(trimmed);
    setKeyInput('');
    await refreshMaskedKey();
    setStatus('已保存到本机扩展存储（storage.local），不会同步到云端。');
  }

  async function clearKey(): Promise<void> {
    await keyStore.clearKey();
    await refreshMaskedKey();
    setKeyInput('');
    setStatus('已清除 API Key。');
  }

  return (
    <main className="app">
      <p className="eyebrow">DocReview</p>
      <h1>核稿设置</h1>
      <p className="status">
        扩展读取当前公文全文，交给 AI 核稿。点「接受」只替换这一处文字，不会替你保存或提交 OA。
      </p>

      <section className="settings">
        <label className="field-label" htmlFor="deepseek-key">
          DeepSeek API Key
        </label>
        <input
          id="deepseek-key"
          className="field-input"
          type="password"
          autoComplete="off"
          placeholder="sk-…"
          value={keyInput}
          onChange={(event) => setKeyInput(event.target.value)}
        />
        <div className="field-actions">
          <button type="button" className="btn primary" onClick={() => void saveKey()}>
            保存
          </button>
          <button type="button" className="btn" onClick={() => void clearKey()}>
            清除
          </button>
        </div>
        <p className="field-note">
          {savedMasked === null
            ? '尚未保存 Key。'
            : `当前已保存：${savedMasked}`}
        </p>
        {status.length > 0 && <p className="field-status">{status}</p>}

        <label className="field-label" htmlFor="thinking-level">
          思考档位
        </label>
        <select
          id="thinking-level"
          className="field-input"
          value={thinkingLevel}
          onChange={(event) => {
            const next = event.target.value;
            if (!isThinkingLevel(next)) return;
            setThinkingLevel(next);
            void thinkingStore.setLevel(next).then(() => {
              setStatus(
                next === 'none'
                  ? '已设为 none（关闭思考），核稿更快。'
                  : `已设为 ${THINKING_LEVEL_LABELS[next]}，核稿可能更慢。`,
              );
            });
          }}
        >
          {THINKING_LEVELS.map((level) => (
            <option key={level} value={level}>
              {THINKING_LEVEL_LABELS[level]}
            </option>
          ))}
        </select>
        <p className="field-note">
          对 DeepSeek 生效；以后接入的模型共用这一档，不会为每家再做一个开关。
        </p>
      </section>
    </main>
  );
}
