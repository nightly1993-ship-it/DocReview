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
  let thinkingNote = '当前接入未发送思考控制参数，由模型服务决定。';
  const format = p.api === 'openai-responses' ? 'openai' : p.api === 'google-generative-ai' ? 'google'
    : p.api === 'anthropic-messages' ? ['anthropic', 'anthropic-adaptive'].includes(p.thinkingFormat) ? p.thinkingFormat : 'none'
    : p.api === 'openai-completions' && ['deepseek', 'glm', 'openai', 'openrouter'].includes(p.thinkingFormat) ? p.thinkingFormat : 'none';
  if (p.api !== 'openai-codex-responses') switch (format) {
    case 'deepseek':
      levels = ['none','low','medium','high','xhigh','max']; effective = l => l === 'minimal' ? 'low' : l; thinkingNote = '显示实际请求档位；旧 minimal 映射为 low。'; break;
    case 'glm':
      levels = ['low','high','max']; effective = l => ['none','minimal','low'].includes(l) ? 'low' : ['medium','high'].includes(l) ? 'high' : 'max'; thinkingNote = '此接入持续启用思考，实际档位为 low / high / max。'; break;
    case 'anthropic-adaptive':
      levels = ['low','medium','high']; effective = l => ['none','minimal'].includes(l) ? 'low' : ['xhigh','max'].includes(l) ? 'high' : l; thinkingNote = '自适应思考；当前适配器使用 low / medium / high，不保证关闭思考。'; break;
    case 'openai':
      levels = p.api === 'openai-responses' ? ['none','low','medium','high','xhigh','max'] : ['none','minimal','low','medium','high'];
      effective = l => p.api === 'openai-responses' ? l === 'minimal' ? 'low' : l : l === 'max' || l === 'xhigh' ? 'high' : l;
      thinkingNote = 'none 不发送 effort，使用服务默认值；其他选项与实际请求值一致。'; break;
    case 'google':
      levels = ['none']; thinkingNote = '当前 Gemini 适配器使用服务默认思考，不提供未落实到请求的强度档位。'; break;
    case 'anthropic':
      if (p.maxTokens >= 2048) { levels = THINKING_LEVELS; effective = l => l; }
      thinkingNote = p.maxTokens < 2048 ? '当前输出预算不足 2048 tokens，适配器不发送手动思考预算。' : '手动思考预算受输出上限约束，至少为答案预留 1024 tokens。'; break;
    case 'openrouter':
      levels = THINKING_LEVELS; effective = l => l; thinkingNote = '发送 OpenRouter reasoning 参数，最终支持取决于路由型号。'; break;
  }
  const streaming = p.api === 'openai-codex-responses' || usesCompletionsSse(p);
  const structuredOutput = p.api === 'openai-completions' ? p.compat?.jsonMode === false ? 'prompt-only' : 'json-request' : p.api === 'openai-responses' || p.api === 'google-generative-ai' ? 'json-request' : 'prompt-only';
  return { knownModel, levels, effective, thinkingNote, streaming, structuredOutput, outputLimit: modelOutputLimit(p) };
}
