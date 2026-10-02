import { usesCompletionsSse } from './api-adapters';
import { getProviderPreset } from './model-catalog';
import { authBindingOf, type ProviderProfile } from './provider-profile';
import { modelOutputLimit } from './vendor-catalog';
import { THINKING_LEVELS, type ThinkingLevel } from './thinking';

export interface ModelCapabilities {
  knownModel: boolean;
  levels: readonly ThinkingLevel[];
  effective(level: ThinkingLevel): ThinkingLevel;
  thinkingNote: string;
  streaming: boolean;
  structuredOutput: 'json-request' | 'prompt-only';
  outputLimit?: number;
}
/** Describe the actual adapter path for the selected model. Unknown model support is never inferred from its name. */
export function modelCapabilities(p: ProviderProfile): ModelCapabilities {
  const preset = getProviderPreset(p.id);
  const knownModel = !!preset && authBindingOf(preset.profile) === authBindingOf(p) && preset.models.some(m => m.id === p.model);
  let levels: readonly ThinkingLevel[] = ['none'];
  let effective: (level: ThinkingLevel) => ThinkingLevel = () => 'none';
  let thinkingNote = '此接入不调整思考强度，由模型服务决定。';
  const format = p.api === 'openai-responses' ? 'openai' : p.api === 'google-generative-ai' ? 'google'
    : p.api === 'anthropic-messages' ? ['anthropic', 'anthropic-adaptive'].includes(p.thinkingFormat) ? p.thinkingFormat : 'none'
    : p.api === 'openai-completions' && ['deepseek', 'glm', 'openai', 'openrouter'].includes(p.thinkingFormat) ? p.thinkingFormat : 'none';
  if (p.api !== 'openai-codex-responses') switch (format) {
    case 'deepseek':
      levels = ['none','low','medium','high','xhigh','max']; effective = l => l === 'minimal' ? 'low' : l; thinkingNote = '思考强度越高，结果通常越细致，但耗时更长。'; break;
    case 'glm':
      levels = ['low','high','max']; effective = l => ['none','minimal','low'].includes(l) ? 'low' : ['medium','high'].includes(l) ? 'high' : 'max'; thinkingNote = '此接入始终开启思考，可选低、高、最强三档。'; break;
    case 'anthropic-adaptive':
      levels = ['low','medium','high']; effective = l => ['none','minimal'].includes(l) ? 'low' : ['xhigh','max'].includes(l) ? 'high' : l; thinkingNote = '此接入为自适应思考，可选低、中、高三档，无法完全关闭思考。'; break;
    case 'openai':
      levels = p.api === 'openai-responses' ? ['none','low','medium','high','xhigh','max'] : ['none','minimal','low','medium','high'];
      effective = l => p.api === 'openai-responses' ? l === 'minimal' ? 'low' : l : l === 'max' || l === 'xhigh' ? 'high' : l;
      thinkingNote = '选择“关闭”时使用模型服务的默认设置。'; break;
    case 'google':
      levels = ['none']; thinkingNote = '此接入使用模型服务默认的思考设置。'; break;
    case 'anthropic':
      if (p.maxTokens >= 2048) { levels = THINKING_LEVELS; effective = l => l; }
      thinkingNote = p.maxTokens < 2048 ? '输出上限低于 2048 tokens 时无法单独设置思考强度。' : '思考会占用输出上限，系统会为回答至少保留 1024 tokens。'; break;
    case 'openrouter':
      levels = THINKING_LEVELS; effective = l => l; thinkingNote = '思考强度能否生效取决于所选型号。'; break;
  }
  const streaming = p.api === 'openai-codex-responses' || usesCompletionsSse(p);
  const structuredOutput = p.api === 'openai-completions' ? p.compat?.jsonMode === false ? 'prompt-only' : 'json-request' : p.api === 'openai-responses' || p.api === 'google-generative-ai' ? 'json-request' : 'prompt-only';
  return { knownModel, levels, effective, thinkingNote, streaming, structuredOutput, outputLimit: modelOutputLimit(p) };
}
