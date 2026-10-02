/**
 * M5 in-page chat helpers. History never includes OA URL, session ids, or
 * fingerprints. The coordinator keeps turns only in page memory.
 */

import { MAX_TEXT_UTF16 } from '../gateway/gateway-limits';

export const MAX_CHAT_MESSAGE_CHARS = 4000;
export const MAX_CHAT_HISTORY_TURNS = 12;
export const MAX_ASSISTANT_CHARS = 8000;

export const CHAT_SYSTEM_PROMPT =
  '你是公文核稿助手。根据用户提供的公文正文讨论修改建议。用中文简要回答。不要声称已经修改、保存或提交公文。不要要求或编造内部系统编号。';

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatWireMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function clipChatText(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max);
}

export function buildChatWireMessages(
  documentText: string | null,
  history: readonly ChatTurn[],
  userText: string,
): readonly ChatWireMessage[] {
  const trimmedUser = clipChatText(userText.trim(), MAX_CHAT_MESSAGE_CHARS);
  const recent = history.slice(-MAX_CHAT_HISTORY_TURNS);
  const messages: ChatWireMessage[] = [{ role: 'system', content: CHAT_SYSTEM_PROMPT }];
  if (documentText !== null && documentText.length > 0) {
    messages.push({
      role: 'system',
      content: `当前公文正文（仅供讨论，未写入编辑器）：\n${clipChatText(documentText, MAX_TEXT_UTF16)}`,
    });
  }
  for (const turn of recent) {
    messages.push({
      role: turn.role,
      content: clipChatText(turn.text, MAX_CHAT_MESSAGE_CHARS),
    });
  }
  messages.push({ role: 'user', content: trimmedUser });
  return messages;
}
