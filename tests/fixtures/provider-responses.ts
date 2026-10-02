export const CODEX_REVIEW_SSE_FIXTURE = [
  'event: response.created',
  'data: {"type":"response.created","response":{"id":"resp_1"}}',
  '',
  'event: response.output_text.delta',
  'data: {"type":"response.output_text.delta","delta":"{\\"schemaVersion\\":1,\\"issues\\":["}',
  '',
  'event: response.output_text.delta',
  'data: {"type":"response.output_text.delta","delta":"]}"}',
  '',
  'event: response.completed',
  'data: {"type":"response.completed","response":{"status":"completed"}}',
  '',
  'data: [DONE]',
  '',
].join('\n');

export const XAI_RESPONSES_FIXTURE = JSON.stringify({
  output: [
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: JSON.stringify({ schemaVersion: 1, issues: [] }),
        },
      ],
    },
  ],
});

export const AGENT_PLAN_RESPONSES_FIXTURE = JSON.stringify({
  output: [
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: JSON.stringify({ schemaVersion: 1, issues: [] }),
        },
      ],
    },
  ],
});

export const AGENT_PLAN_CHAT_FIXTURE = JSON.stringify({
  choices: [
    {
      message: {
        content: JSON.stringify({ schemaVersion: 1, issues: [] }),
      },
    },
  ],
});

/** Live ChatGPT Codex `/backend-api/codex/models` shape with extra keys. */
export const CODEX_MODELS_FIXTURE = JSON.stringify({
  models: [
    {
      slug: 'gpt-5.4-mini',
      display_name: 'GPT-5.4 mini',
      max_input_size: 272000,
      supports_reasoning: true,
    },
    {
      slug: 'gpt-5.5',
      display_name: 'GPT-5.5',
      max_input_size: 272000,
    },
  ],
});

/**
 * SuperGrok `/v1/models` fixture mixing chat and non-conversation ids
 * (imagine image/video, embedding, tts) as an xAI account may expose.
 */
export const XAI_MODELS_FIXTURE = JSON.stringify({
  object: 'list',
  data: [
    { id: 'grok-4.6', object: 'model', owned_by: 'xai' },
    { id: 'grok-4.5', object: 'model', owned_by: 'xai' },
    { id: 'grok-2-imagine-image', object: 'model', owned_by: 'xai' },
    { id: 'grok-2-imagine-video', object: 'model', owned_by: 'xai' },
    { id: 'grok-embedding-v1', object: 'model', owned_by: 'xai' },
    { id: 'grok-tts-2', object: 'model', owned_by: 'xai' },
    { id: 'grok-4.3', object: 'model', owned_by: 'xai' },
  ],
});
