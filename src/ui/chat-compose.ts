import type { DocumentSessionStatus } from '../document/document-session';
import { MAX_CHAT_MESSAGE_CHARS } from '../review/core/chat';

export interface ChatComposeAvailability {
  readonly keyPresent: boolean;
  readonly chatBusy: boolean;
  readonly documentStatus: DocumentSessionStatus;
  readonly mutationBusy: boolean;
}

/**
 * Explains why a chat draft cannot currently be sent, or returns null when
 * ready to submit. Editing the draft stays allowed while the document is
 * reading, failed, or being modified (W10).
 */
export function chatSendBlockedReason(state: ChatComposeAvailability): string | null {
  if (!state.keyPresent) return '请先在扩展设置中配置模型';
  if (state.chatBusy) return 'AI 正在回复…';
  if (state.documentStatus === 'reading') return '正在读取公文，请稍候再发送';
  if (state.documentStatus !== 'ready') return '公文尚未读取成功，请先重新读取后再发送';
  if (state.mutationBusy) return '正在修改公文或套用格式，请等待完成后再发送';
  return null;
}

export function chatDraftLengthError(draft: string): string | null {
  const length = draft.trim().length;
  return length > MAX_CHAT_MESSAGE_CHARS
    ? `问题最多 ${MAX_CHAT_MESSAGE_CHARS} 字（当前 ${length} 字），请精简后再发送。`
    : null;
}

export interface ChatComposerSubmissionState {
  getDraft: () => string;
  setDraft: (next: string) => void;
  getAvailability: () => ChatComposeAvailability;
  onSendChat: (text: string, onAccepted: () => void) => void | boolean | Promise<void | boolean>;
}

/**
 * Shared Enter/button submission controller (W10):
 * - Never clears the draft before the coordinator explicitly accepts the turn.
 * - Prevents duplicate sends while a pre-flight fresh read is in flight.
 * - Only clears the draft if the user has not changed it since submitting.
 */
export function createChatSubmitController(host: ChatComposerSubmissionState) {
  let submitting = false;

  const isImeComposing = (event: { isComposing?: boolean; keyCode?: number }): boolean =>
    event.isComposing === true || event.keyCode === 229;

  const submit = (): Promise<boolean> => {
    if (submitting) return Promise.resolve(false);
    if (chatSendBlockedReason(host.getAvailability()) !== null) return Promise.resolve(false);
    const rawDraft = host.getDraft();
    const text = rawDraft.trim();
    if (text.length === 0 || text.length > MAX_CHAT_MESSAGE_CHARS) return Promise.resolve(false);
    submitting = true;
    let accepted = false;
    const markAccepted = (): void => {
      if (accepted) return;
      accepted = true;
      if (host.getDraft() === rawDraft) {
        host.setDraft('');
      }
    };
    let outcome: void | boolean | Promise<void | boolean>;
    try {
      outcome = host.onSendChat(text, markAccepted);
    } catch {
      submitting = false;
      return Promise.resolve(false);
    }
    return Promise.resolve(outcome)
      .then((result) => {
        if (result === true) markAccepted();
        return accepted;
      })
      .catch(() => false)
      .finally(() => {
        submitting = false;
      });
  };

  const handleKeyDown = (event: {
    key: string;
    shiftKey?: boolean;
    isComposing?: boolean;
    keyCode?: number;
    preventDefault: () => void;
  }): Promise<boolean> => {
    if (isImeComposing(event)) return Promise.resolve(false);
    if (event.key !== 'Enter' || event.shiftKey === true) return Promise.resolve(false);
    event.preventDefault();
    return submit();
  };

  return {
    submit,
    handleKeyDown,
    isSubmitting: () => submitting,
  };
}
