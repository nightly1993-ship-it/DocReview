import { describe, expect, it } from 'vitest';

import {
  CHAT_SYSTEM_PROMPT,
  MAX_CHAT_MESSAGE_CHARS,
  buildChatWireMessages,
} from '../../../src/review/core/chat';

describe('buildChatWireMessages', () => {
  it('adds a system prompt, optional document, history, and the new user turn', () => {
    const messages = buildChatWireMessages(
      '公文正文',
      [{ role: 'user', text: '上一问' }, { role: 'assistant', text: '上一答' }],
      '这一处要不要改？',
    );
    expect(messages[0]).toEqual({ role: 'system', content: CHAT_SYSTEM_PROMPT });
    expect(messages[1]?.content).toContain('公文正文');
    expect(messages.map((item) => item.role)).toEqual([
      'system',
      'system',
      'user',
      'assistant',
      'user',
    ]);
    expect(messages[messages.length - 1]?.content).toBe('这一处要不要改？');
    expect(JSON.stringify(messages)).not.toContain('fingerprint');
    expect(JSON.stringify(messages)).not.toContain('192.168');
  });

  it('clips overly long user text', () => {
    const messages = buildChatWireMessages(null, [], 'x'.repeat(MAX_CHAT_MESSAGE_CHARS + 20));
    expect(messages[messages.length - 1]?.content.length).toBe(MAX_CHAT_MESSAGE_CHARS);
  });
});
