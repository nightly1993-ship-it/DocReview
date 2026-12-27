/**
 * M5 in-page chat helpers. History never includes OA URL, session ids, or
 * fingerprints. The coordinator keeps turns only in page memory.
 */

import { MAX_TEXT_UTF16 } from '../gateway/gateway-limits';

export const MAX_CHAT_MESSAGE_CHARS = 4000;
export const MAX_CHAT_HISTORY_TURNS = 12;
/** Shared total wire message cap enforced by both builder and Background parser (W09). */
export const MAX_CHAT_WIRE_MESSAGES = MAX_CHAT_HISTORY_TURNS + 4;
export const MAX_ASSISTANT_CHARS = 8000;
export const MAX_CHAT_SUGGESTIONS_CHARS = 8000;

// 2026-11-04 实测：回答让用户去“审阅—显示标记”，但该 OA 内 WPS 的修订设置不可用。
export const CHAT_SYSTEM_PROMPT =
  '你是公文核稿助手。根据用户提供的公文正文讨论修改建议。用中文简要回答。不要声称已经修改、保存或提交公文。不要要求或编造内部系统编号。'
  + '公文在 OA 内嵌的 WPS 中编辑，修改痕迹由系统自动记录，用户无法切换修订、显示标记或视图设置；'
  + '说明手动改法时，只说在正文中把哪些文字改成什么，不要让用户操作审阅、修订或视图菜单。';

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  /** Set when sending a user turn failed so it is shown distinctly and omitted from future prompts (W09). */
  failed?: true;
}

export interface ChatWireMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Clips text to at most `max` UTF-16 code units without splitting a surrogate pair (W08).
 */
export function clipChatText(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 0) return '';
  let end = max;
  const lastCode = text.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

/** One review card as the user sees it: its on-screen number and state. */
export interface ChatSuggestion {
  ordinal: number;
  title: string;
  originalText: string;
  suggestedText: string;
  explanation: string;
  /** 待处理 / 已修改（已写入公文） / 已忽略 / 需手动处理：原因 */
  status: string;
  /** Sub-items on a merged or conflicting card so chat can discuss each one. */
  members?: readonly {
    title: string;
    originalText: string;
    suggestedText: string;
    explanation: string;
  }[];
}

/**
 * The review cards, numbered as on screen, so a question such as “第6条” names
 * the same card for the model (2026-11-03 实测：对话看不到核稿建议，无法回答).
 */
export function describeSuggestionsForChat(
  items: readonly ChatSuggestion[],
  contextChanged = false,
): string | null {
  if (items.length === 0) return null;
  const lines = items.map((item) => {
    const memberDetails = item.members !== undefined && item.members.length > 0
      ? `\n包含子建议：\n${item.members.map((member, index) => {
          const memberChange = member.originalText === member.suggestedText
            ? `原文：${member.originalText}（仅提醒）`
            : `原文：${member.originalText} → 建议：${member.suggestedText}`;
          return `  ${index + 1}. ${member.title}：${memberChange}；说明：${member.explanation}`;
        }).join('\n')}`
      : '';
    const change = item.originalText === item.suggestedText
      ? item.members !== undefined && item.members.length > 0
        ? `原文：${item.originalText}（多条建议存在冲突，请参考下方子建议）`
        : `原文：${item.originalText}（仅提醒，未给出修改文字）`
      : `原文：${item.originalText}\n修改建议：${item.suggestedText}`;
    return `第${item.ordinal}条（${item.title}，${item.status}）\n${change}\n说明：${item.explanation}${memberDetails}`;
  });
  const header = contextChanged
    ? '以下为此前核稿建议（编号与侧栏一致；公文在核稿后已手动修改，这些建议仅对应核稿时的旧版本正文，请以上方最新正文为准）：\n'
    : '本次核稿建议（编号与侧栏一致）：\n';
  return clipChatText(`${header}${lines.join('\n\n')}`, MAX_CHAT_SUGGESTIONS_CHARS);
}

/**
 * 2026-11-05 实测：一次修改的结果无法确认（页面暂停修改）后，正文和卡片状态仍是
 * 修改前的样子，模型据此断言“尚未写入公文”，而公文实际已改。锁定时补充这条说明。
 */
export const CHAT_UNCERTAIN_NOTE =
  '注意：本页最近一次修改的结果无法确认，页面已暂停修改功能。上面的正文和建议状态可能与公文实际内容不一致；'
  + '用户问到某条是否已经修改时，请说明需以公文中的实际内容为准，不要断言“尚未写入”或“已经写入”。';

/** Selects the most recent complete user/assistant Q&A pairs within `budget` turns (W09). */
function selectRecentHistoryTurns(
  history: readonly ChatTurn[],
  budget: number,
): readonly ChatTurn[] {
  if (budget <= 0 || history.length === 0) return [];
  const valid = history.filter((turn) => turn.failed !== true && turn.text.length > 0);
  const selected: ChatTurn[] = [];
  for (let i = valid.length - 1; i >= 0;) {
    const current = valid[i]!;
    if (current.role === 'assistant' && i > 0 && valid[i - 1]!.role === 'user') {
      if (selected.length + 2 > budget) break;
      selected.push(current, valid[i - 1]!);
      i -= 2;
      continue;
    }
    i -= 1;
  }
  return selected.reverse();
}

export function buildChatWireMessages(
  documentText: string | null,
  history: readonly ChatTurn[],
  userText: string,
  suggestions: string | null = null,
  uncertain = false,
): readonly ChatWireMessage[] {
  const trimmedUser = clipChatText(userText.trim(), MAX_CHAT_MESSAGE_CHARS);
  const systemMessages: ChatWireMessage[] = [{ role: 'system', content: CHAT_SYSTEM_PROMPT }];
  if (documentText !== null) {
    if (documentText.length === 0) {
      systemMessages.push({
        role: 'system',
        content: '当前公文正文为空（读取自编辑器，编辑器中目前没有正文文字；对话不会修改公文）。',
      });
    } else {
      const clipped = clipChatText(documentText, MAX_TEXT_UTF16);
      const truncated = clipped.length < documentText.length;
      systemMessages.push({
        role: 'system',
        // The text is the editor's current content, accepted changes included;
        // the old “未写入编辑器” label made the model deny accepted changes (2026-11-03 实测).
        // When exceeding MAX_TEXT_UTF16, state the exact included range (W08) without raising the cap.
        content: truncated
          ? `当前公文正文节选（读取自编辑器，已包含已接受的修改；受传输长度限制仅包含前 ${clipped.length} / ${documentText.length} 个字符，末尾 ${documentText.length - clipped.length} 个字符未包含；对话不会修改公文）：\n${clipped}`
          : `当前公文正文（读取自编辑器，已包含已接受的修改；对话不会修改公文）：\n${clipped}`,
      });
    }
  }
  if (suggestions !== null && suggestions.length > 0) {
    systemMessages.push({ role: 'system', content: suggestions });
  }
  if (uncertain) {
    systemMessages.push({ role: 'system', content: CHAT_UNCERTAIN_NOTE });
  }
  // Reserve slots for all system messages plus the current user question first,
  // then fit the most recent complete Q&A pairs within MAX_CHAT_WIRE_MESSAGES (W09).
  const fixedCount = systemMessages.length + 1;
  const historyBudget = Math.min(
    MAX_CHAT_HISTORY_TURNS,
    Math.max(0, MAX_CHAT_WIRE_MESSAGES - fixedCount),
  );
  const recent = selectRecentHistoryTurns(history, historyBudget);
  const messages: ChatWireMessage[] = [...systemMessages];
  for (const turn of recent) {
    messages.push({
      role: turn.role,
      content: clipChatText(turn.text, MAX_CHAT_MESSAGE_CHARS),
    });
  }
  messages.push({ role: 'user', content: trimmedUser });
  return messages;
}
