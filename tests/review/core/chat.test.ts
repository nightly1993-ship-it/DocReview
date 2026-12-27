import { describe, expect, it } from 'vitest';

import {
  CHAT_SYSTEM_PROMPT,
  CHAT_UNCERTAIN_NOTE,
  MAX_CHAT_MESSAGE_CHARS,
  MAX_CHAT_WIRE_MESSAGES,
  buildChatWireMessages,
  clipChatText,
  describeSuggestionsForChat,
  type ChatTurn,
} from '../../../src/review/core/chat';
import { MAX_TEXT_UTF16 } from '../../../src/review/gateway/gateway-limits';
import { parseChatRequest } from '../../../src/review/messages';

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

  it('tells the model the OA editor offers no revision or view settings', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('用户无法切换修订、显示标记或视图设置');
    expect(CHAT_SYSTEM_PROMPT).toContain('不要让用户操作审阅、修订或视图菜单');
  });

  it('clips overly long user text', () => {
    const messages = buildChatWireMessages(null, [], 'x'.repeat(MAX_CHAT_MESSAGE_CHARS + 20));
    expect(messages[messages.length - 1]?.content.length).toBe(MAX_CHAT_MESSAGE_CHARS);
  });
});

describe('review cards in the chat context (2.1.67)', () => {
  it('numbers the cards as the sidebar does and states each one’s status', () => {
    const text = describeSuggestionsForChat([
      { ordinal: 1, title: '错漏字', originalText: '事顶', suggestedText: '事项', explanation: '笔误', status: '已修改' },
      { ordinal: 2, title: '表述一致性', originalText: '品牌型号', suggestedText: '品牌型号', explanation: '请核实', status: '需手动处理：涉及表格' },
    ])!;
    expect(text).toContain('第1条（错漏字，已修改）\n原文：事顶\n修改建议：事项\n说明：笔误');
    expect(text).toContain('第2条（表述一致性，需手动处理：涉及表格）\n原文：品牌型号（仅提醒，未给出修改文字）');
    expect(describeSuggestionsForChat([])).toBeNull();
  });

  it('warns the model when the last change could not be confirmed (2026-11-05 实测)', () => {
    const messages = buildChatWireMessages('正文', [], '第3条改了吗？', '本次核稿建议：\n第3条（待处理）', true);
    expect(messages.map(message => message.role)).toEqual(['system', 'system', 'system', 'system', 'user']);
    expect(messages[3]!.content).toBe(CHAT_UNCERTAIN_NOTE);
    expect(CHAT_UNCERTAIN_NOTE).toContain('以公文中的实际内容为准');
    expect(buildChatWireMessages('正文', [], '问', null, false).some(message => message.content === CHAT_UNCERTAIN_NOTE)).toBe(false);
  });

  it('sends the cards as a separate system message after the document', () => {
    const messages = buildChatWireMessages('正文', [], '第2条怎么改？', '本次核稿建议（编号与侧栏一致）：\n第2条');
    expect(messages.map(message => message.role)).toEqual(['system', 'system', 'system', 'user']);
    expect(messages[2]!.content).toContain('第2条');
    expect(buildChatWireMessages('正文', [], '问')).toHaveLength(3);
  });
});

describe('W08 chat truncation, surrogate boundaries, and stale-suggestion disclosure', () => {
  it('treats exact 20,000 UTF-16 code units as full body and discloses truncation at 20,001 without widening the cap', () => {
    const exact = '文'.repeat(MAX_TEXT_UTF16);
    const exactMessages = buildChatWireMessages(exact, [], '概述');
    expect(exactMessages[1]!.content).toContain('当前公文正文（读取自编辑器');
    expect(exactMessages[1]!.content).not.toContain('节选');
    expect(exactMessages[1]!.content).toContain(exact);

    const over = `${'文'.repeat(MAX_TEXT_UTF16)}末`;
    const overMessages = buildChatWireMessages(over, [], '概述');
    expect(overMessages[1]!.content).toContain('当前公文正文节选');
    expect(overMessages[1]!.content).toContain(`前 ${MAX_TEXT_UTF16} / ${MAX_TEXT_UTF16 + 1} 个字符`);
    expect(overMessages[1]!.content).toContain('末尾 1 个字符未包含');
    expect(overMessages[1]!.content).not.toContain('末\n');
    expect(overMessages[1]!.content.endsWith('文')).toBe(true);
    expect(parseChatRequest(overMessages).ok).toBe(true);
  });

  it('does not split a UTF-16 surrogate pair at the 20,000-unit clipping boundary', () => {
    const extChar = '\u{20000}';
    const text = `${'文'.repeat(MAX_TEXT_UTF16 - 1)}${extChar}尾`;
    expect(text.length).toBe(MAX_TEXT_UTF16 + 2);
    const clipped = clipChatText(text, MAX_TEXT_UTF16);
    expect(clipped.length).toBe(MAX_TEXT_UTF16 - 1);
    expect(clipped.isWellFormed()).toBe(true);

    const messages = buildChatWireMessages(text, [], '检查末尾');
    expect(messages[1]!.content.isWellFormed()).toBe(true);
    expect(messages[1]!.content).toContain(`前 ${MAX_TEXT_UTF16 - 1} / ${text.length} 个字符`);
  });

  it('reports an empty editor body explicitly and marks stale suggestions after manual edits', () => {
    const emptyMessages = buildChatWireMessages('', [], '现在还有内容吗？');
    expect(emptyMessages[1]!.content).toContain('当前公文正文为空');
    const stale = describeSuggestionsForChat([
      { ordinal: 1, title: '错漏字', originalText: '事顶', suggestedText: '事项', explanation: '笔误', status: '待处理' },
    ], true)!;
    expect(stale).toContain('已手动修改');
    expect(stale).toContain('仅对应核稿时的旧版本正文');
  });
});

describe('W09 shared chat wire budget and failed-turn isolation', () => {
  const makeHistory = (pairs: number): ChatTurn[] => {
    const turns: ChatTurn[] = [];
    for (let i = 1; i <= pairs; i += 1) {
      turns.push({ role: 'user', text: `第${i}问` }, { role: 'assistant', text: `第${i}答` });
    }
    return turns;
  };

  it('always passes parseChatRequest across all combinations of document, suggestions, write-lock, and 10..14 history turns', () => {
    const docs: (string | null)[] = [null, '', '公文正文', '文'.repeat(MAX_TEXT_UTF16 + 50)];
    const suggestionsList: (string | null)[] = [null, '本次核稿建议（编号与侧栏一致）：\n第1条'];
    const uncertainList = [false, true];
    const histories: ChatTurn[][] = [
      makeHistory(5),
      [...makeHistory(5), { role: 'user', text: '失败的问题', failed: true }],
      makeHistory(6),
      [...makeHistory(6), { role: 'user', text: '刚才失败的问题', failed: true }],
      makeHistory(7),
    ];

    for (const doc of docs) {
      for (const suggestions of suggestionsList) {
        for (const uncertain of uncertainList) {
          for (const history of histories) {
            const wire = buildChatWireMessages(doc, history, '当前问题', suggestions, uncertain);
            expect(wire.length).toBeLessThanOrEqual(MAX_CHAT_WIRE_MESSAGES);
            expect(parseChatRequest(wire).ok).toBe(true);
            if (uncertain) {
              expect(wire.some((msg) => msg.role === 'system' && msg.content === CHAT_UNCERTAIN_NOTE)).toBe(true);
            }
            expect(wire.some((msg) => msg.content.includes('失败的问题'))).toBe(false);
            expect(wire[wire.length - 1]).toEqual({ role: 'user', content: '当前问题' });
          }
        }
      }
    }
  });

  it('keeps the latest complete Q&A pairs and never drops CHAT_UNCERTAIN_NOTE when history is full (12 turns + doc + suggestions + lock)', () => {
    const history = makeHistory(6); // 12 turns
    const wire = buildChatWireMessages(
      '当前正文',
      history,
      '第1条写进去了吗？',
      '本次核稿建议（编号与侧栏一致）：\n第1条',
      true,
    );
    expect(wire.length).toBe(15); // 4 system + 5 pairs (10) + 1 current user = 15 <= 16
    expect(parseChatRequest(wire).ok).toBe(true);
    expect(wire.some((m) => m.content === CHAT_UNCERTAIN_NOTE)).toBe(true);
    // Drops the oldest pair (第1问/第1答), keeps 第2..第6 pairs cleanly paired.
    const nonSystem = wire.filter((m) => m.role !== 'system');
    expect(nonSystem.map((m) => m.content)).toEqual([
      '第2问', '第2答', '第3问', '第3答', '第4问', '第4答', '第5问', '第5答', '第6问', '第6答', '第1条写进去了吗？',
    ]);
  });
});
