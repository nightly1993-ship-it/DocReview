import type { ApiType } from './provider-profile';

export const FINISH_REASONS = ['pending', 'unknown', 'stop', 'length', 'filtered', 'incomplete', 'error', 'tool-call'] as const;
export type FinishReason = (typeof FINISH_REASONS)[number];
export interface TokenUsage { inputTokens?: number; outputTokens?: number; reasoningTokens?: number; totalTokens?: number }
export interface ReviewUsage extends TokenUsage { requestedTokens: number | null; finish: FinishReason }
const tokenKeys = ['inputTokens', 'outputTokens', 'reasoningTokens', 'totalTokens'] as const;
const numeric = (v: unknown): number | undefined => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 100_000_000 ? v : undefined;
function record(v: unknown): Record<string, unknown> { return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}; }
export function parseReviewUsage(v: unknown): ReviewUsage | null {
  const r = record(v), keys = Reflect.ownKeys(r);
  if (!keys.includes('requestedTokens') || !keys.includes('finish') || keys.some(k => typeof k !== 'string' || !['requestedTokens', 'finish', ...tokenKeys].includes(k) || !Object.hasOwn(Object.getOwnPropertyDescriptor(r,k) ?? {}, 'value'))) return null;
  if (r.requestedTokens !== null && (numeric(r.requestedTokens) === undefined || (r.requestedTokens as number) > 1_000_000)) return null;
  if (!(FINISH_REASONS as readonly unknown[]).includes(r.finish)) return null;
  const result: ReviewUsage = { requestedTokens: r.requestedTokens as number | null, finish: r.finish as FinishReason };
  for (const k of tokenKeys) { if (Object.hasOwn(r,k)) { const n = numeric(r[k]); if (n === undefined) return null; result[k] = n; } }
  return result;
}
export function normalizeFinish(value: unknown): FinishReason {
  if (['stop','end_turn','stop_sequence','STOP','completed'].includes(String(value))) return 'stop';
  if (['length','max_tokens','max_output_tokens','MAX_TOKENS'].includes(String(value))) return 'length';
  if (['content_filter','SAFETY','BLOCKLIST','PROHIBITED_CONTENT','refusal'].includes(String(value))) return 'filtered';
  if (['tool_calls','function_call','tool_use'].includes(String(value))) return 'tool-call';
  if (['incomplete','pause_turn'].includes(String(value))) return 'incomplete';
  if (['failed','error','cancelled'].includes(String(value))) return 'error';
  return 'unknown';
}
/** Only bounded counts survive; never retain response content or arbitrary reason strings. */
export function usageFromResponse(api: ApiType, outer: unknown): TokenUsage & { finish: FinishReason } {
  const r = record(outer), u = record(api === 'google-generative-ai' ? r.usageMetadata : r.usage);
  const result: TokenUsage & { finish: FinishReason } = { finish: 'unknown' };
  const add = (key: keyof TokenUsage, value: unknown) => { const n = numeric(value); if (n !== undefined) result[key] = n; };
  if (api === 'google-generative-ai') {
    add('inputTokens', u.promptTokenCount); add('reasoningTokens', u.thoughtsTokenCount); add('totalTokens', u.totalTokenCount);
    const answer = numeric(u.candidatesTokenCount), thoughts = numeric(u.thoughtsTokenCount);
    // Gemini reports candidate text and thinking separately; sum only when both exist.
    if (answer !== undefined && thoughts !== undefined) add('outputTokens', answer + thoughts);
    result.finish = normalizeFinish(record(Array.isArray(r.candidates) ? r.candidates[0] : null).finishReason);
  } else {
    add('inputTokens', u.prompt_tokens ?? u.input_tokens); add('outputTokens', u.completion_tokens ?? u.output_tokens); add('totalTokens', u.total_tokens);
    const details = record(u.completion_tokens_details ?? u.output_tokens_details);
    add('reasoningTokens', details.reasoning_tokens ?? details.thinking_tokens);
    const choice = record(Array.isArray(r.choices) ? r.choices[0] : null);
    result.finish = normalizeFinish(choice.finish_reason ?? r.stop_reason ?? record(r.incomplete_details).reason ?? r.status);
    if (r.error) result.finish = 'error';
  }
  return result;
}
export function usageFromBody(api: ApiType, body: string): TokenUsage & { finish: FinishReason } {
  const result: TokenUsage & { finish: FinishReason } = { finish: 'unknown' };
  try { return usageFromResponse(api, JSON.parse(body)); } catch { /* Codex SSE. */ }
  if (api !== 'openai-codex-responses') return result;
  for (const line of body.split('\n')) {
    if (!line.startsWith('data:')) continue;
    try { const e = record(JSON.parse(line.slice(5))); if (e.type === 'response.completed' || e.type === 'response.incomplete' || e.type === 'response.failed') Object.assign(result, usageFromResponse(api,e.response)); } catch { /* Invalid events remain handled by the answer parser. */ }
  }
  return result;
}
export const FINISH_LABELS: Record<FinishReason, string> = { pending:'请求中', unknown:'接口未提供', stop:'正常结束', length:'达到输出上限', filtered:'内容被过滤', incomplete:'响应未完成', error:'上游错误', 'tool-call':'返回工具调用' };
