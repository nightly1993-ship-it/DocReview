import { describe, expect, it, vi } from 'vitest';
import {
  chatSendBlockedReason,
  createChatSubmitController,
  type ChatComposeAvailability,
} from '../../src/ui/chat-compose';

describe('chat composer submission controller (W10)', () => {
  it('explains why sending is blocked while reading, failed, mutating, busy, or unconfigured', () => {
    expect(chatSendBlockedReason({ keyPresent: false, chatBusy: false, documentStatus: 'ready', mutationBusy: false }))
      .toContain('配置模型');
    expect(chatSendBlockedReason({ keyPresent: true, chatBusy: true, documentStatus: 'ready', mutationBusy: false }))
      .toContain('正在回复');
    expect(chatSendBlockedReason({ keyPresent: true, chatBusy: false, documentStatus: 'reading', mutationBusy: false }))
      .toContain('正在读取公文');
    expect(chatSendBlockedReason({ keyPresent: true, chatBusy: false, documentStatus: 'failed', mutationBusy: false }))
      .toContain('重新读取');
    expect(chatSendBlockedReason({ keyPresent: true, chatBusy: false, documentStatus: 'ready', mutationBusy: true }))
      .toContain('正在修改公文');
    expect(chatSendBlockedReason({ keyPresent: true, chatBusy: false, documentStatus: 'ready', mutationBusy: false }))
      .toBeNull();
  });

  it('preserves draft on both button click and Enter while reading, failed, or mutating', async () => {
    for (const availability of [
      { keyPresent: true, chatBusy: false, documentStatus: 'reading', mutationBusy: false },
      { keyPresent: true, chatBusy: false, documentStatus: 'failed', mutationBusy: false },
      { keyPresent: true, chatBusy: false, documentStatus: 'ready', mutationBusy: true },
    ] satisfies ChatComposeAvailability[]) {
      let draft = '请帮我核对这一句';
      const onSendChat = vi.fn();
      const controller = createChatSubmitController({
        getDraft: () => draft,
        setDraft: (next) => { draft = next; },
        getAvailability: () => availability,
        onSendChat,
      });

      expect(await controller.submit()).toBe(false);
      const preventDefault = vi.fn();
      expect(await controller.handleKeyDown({ key: 'Enter', preventDefault })).toBe(false);
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(onSendChat).not.toHaveBeenCalled();
      expect(draft).toBe('请帮我核对这一句');
    }
  });

  it('ignores IME composition Enter and Shift+Enter without clearing draft or sending', async () => {
    let draft = '关于通知';
    const onSendChat = vi.fn();
    const controller = createChatSubmitController({
      getDraft: () => draft,
      setDraft: (next) => { draft = next; },
      getAvailability: () => ({ keyPresent: true, chatBusy: false, documentStatus: 'ready', mutationBusy: false }),
      onSendChat,
    });

    const p1 = vi.fn();
    expect(await controller.handleKeyDown({ key: 'Enter', isComposing: true, preventDefault: p1 })).toBe(false);
    expect(p1).not.toHaveBeenCalled();

    const p2 = vi.fn();
    expect(await controller.handleKeyDown({ key: 'Enter', keyCode: 229, preventDefault: p2 })).toBe(false);
    expect(p2).not.toHaveBeenCalled();

    const p3 = vi.fn();
    expect(await controller.handleKeyDown({ key: 'Enter', shiftKey: true, preventDefault: p3 })).toBe(false);
    expect(p3).not.toHaveBeenCalled();

    expect(onSendChat).not.toHaveBeenCalled();
    expect(draft).toBe('关于通知');
  });

  it('keeps draft when coordinator rejects (e.g. session invalidated during fresh read) and sends once after recovery', async () => {
    let draft = '第一条要不要改？';
    let availability: ChatComposeAvailability = {
      keyPresent: true, chatBusy: false, documentStatus: 'reading', mutationBusy: false,
    };
    let resolvePending: ((accepted: boolean) => void) | null = null;
    const onSendChat = vi.fn((_text: string, onAccepted: () => void) => new Promise<boolean>((resolve) => {
      resolvePending = (accepted) => {
        if (accepted) onAccepted();
        resolve(accepted);
      };
    }));
    const controller = createChatSubmitController({
      getDraft: () => draft,
      setDraft: (next) => { draft = next; },
      getAvailability: () => availability,
      onSendChat,
    });

    // While reading: blocked, draft preserved.
    expect(await controller.submit()).toBe(false);
    expect(draft).toBe('第一条要不要改？');

    // Document becomes ready, user sends, but pre-flight fails (session invalidated).
    availability = { ...availability, documentStatus: 'ready' };
    const firstAttempt = controller.submit();
    // Duplicate Enter while pre-flight is running must not double-send.
    expect(await controller.handleKeyDown({ key: 'Enter', preventDefault: vi.fn() })).toBe(false);
    expect(onSendChat).toHaveBeenCalledTimes(1);
    resolvePending!(false);
    expect(await firstAttempt).toBe(false);
    expect(draft).toBe('第一条要不要改？');

    // Retry succeeds and clears draft exactly once.
    const secondAttempt = controller.handleKeyDown({ key: 'Enter', preventDefault: vi.fn() });
    resolvePending!(true);
    expect(await secondAttempt).toBe(true);
    expect(onSendChat).toHaveBeenCalledTimes(2);
    expect(draft).toBe('');
  });

  it('does not erase newer text if user keeps typing before acceptance', async () => {
    let draft = '第一问';
    let triggerAccept: (() => void) | null = null;
    const controller = createChatSubmitController({
      getDraft: () => draft,
      setDraft: (next) => { draft = next; },
      getAvailability: () => ({ keyPresent: true, chatBusy: false, documentStatus: 'ready', mutationBusy: false }),
      onSendChat: (_text, onAccepted) => {
        triggerAccept = onAccepted;
        return new Promise<boolean>((resolve) => {
          setTimeout(() => {
            triggerAccept?.();
            resolve(true);
          }, 0);
        });
      },
    });

    const pending = controller.submit();
    draft = '第一问（补充说明）';
    expect(await pending).toBe(true);
    expect(draft).toBe('第一问（补充说明）');
  });

  it('rejects drafts exceeding MAX_CHAT_MESSAGE_CHARS visibly while allowing exact 4000 UTF-16 units', async () => {
    const exactEmoji = '甲'.repeat(3998) + '😀';
    expect(exactEmoji.length).toBe(4000);
    const overEmoji = '甲'.repeat(3999) + '😀';
    expect(overEmoji.length).toBe(4001);

    let draft = overEmoji;
    const onSendChat = vi.fn(async (_text: string, onAccepted: () => void) => {
      onAccepted();
      return true;
    });
    const controller = createChatSubmitController({
      getDraft: () => draft,
      setDraft: (next) => { draft = next; },
      getAvailability: () => ({ keyPresent: true, chatBusy: false, documentStatus: 'ready', mutationBusy: false }),
      onSendChat,
    });

    expect(await controller.submit()).toBe(false);
    expect(onSendChat).not.toHaveBeenCalled();
    expect(draft).toBe(overEmoji);

    draft = '甲'.repeat(4000) + '只看最后一行';
    expect(await controller.submit()).toBe(false);
    expect(onSendChat).not.toHaveBeenCalled();
    expect(draft).toHaveLength(4006);

    draft = exactEmoji;
    expect(await controller.submit()).toBe(true);
    expect(onSendChat).toHaveBeenCalledTimes(1);
    expect(onSendChat.mock.calls[0]?.[0]).toBe(exactEmoji);
    expect(draft).toBe('');
  });
});
