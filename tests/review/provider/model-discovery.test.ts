import { describe, expect, it, vi } from 'vitest';

import {
  CODEX_MODELS_URL,
  MAX_DISCOVERED_MODELS,
  XAI_MODELS_URL,
  parseCodexModelsResponse,
  parseXaiModelsResponse,
  runModelsDiscovery,
} from '../../../src/review/provider/model-discovery';
import { CODEX_MODELS_FIXTURE, XAI_MODELS_FIXTURE } from '../../fixtures/provider-responses';

describe('parseCodexModelsResponse (connection-time discovery)', () => {
  it('accepts a bounded models array with slug/id and display_name/name', () => {
    const result = parseCodexModelsResponse(CODEX_MODELS_FIXTURE);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.models).toEqual([
        { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' },
        { id: 'gpt-5.5', label: 'GPT-5.5' },
      ]);
    }
  });

  it('accepts id/name aliases and ignores extra upstream keys', () => {
    const result = parseCodexModelsResponse(
      JSON.stringify({
        models: [
          { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', capacity: 128000 },
        ],
      }),
    );
    expect(result).toEqual({
      ok: true,
      models: [{ id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' }],
    });
  });

  it('fails closed on invalid JSON, non-objects, and missing models arrays', () => {
    expect(parseCodexModelsResponse('not json').ok).toBe(false);
    expect(parseCodexModelsResponse('[]').ok).toBe(false);
    expect(parseCodexModelsResponse('null').ok).toBe(false);
    expect(parseCodexModelsResponse(JSON.stringify({ data: [] })).ok).toBe(false);
    expect(parseCodexModelsResponse(JSON.stringify({ models: [] })).ok).toBe(false);
    expect(parseCodexModelsResponse(JSON.stringify({ models: 'x' })).ok).toBe(false);
  });

  it('fails closed when an entry lacks a valid slug/id or name', () => {
    expect(
      parseCodexModelsResponse(JSON.stringify({ models: [{ display_name: 'X' }] })).ok,
    ).toBe(false);
    expect(
      parseCodexModelsResponse(JSON.stringify({ models: [{ slug: '' }] })).ok,
    ).toBe(false);
    expect(
      parseCodexModelsResponse(JSON.stringify({ models: [{ slug: 42, id: 'm' }] })).ok,
    ).toBe(false);
    expect(
      parseCodexModelsResponse(JSON.stringify({ models: [{ slug: 'm' }] })).ok,
    ).toBe(false);
    expect(
      parseCodexModelsResponse(JSON.stringify({ models: ['m'] })).ok,
    ).toBe(false);
  });

  it('fails closed on overlong or CR-containing ids/labels', () => {
    expect(
      parseCodexModelsResponse(
        JSON.stringify({ models: [{ slug: 'x'.repeat(129), name: 'X' }] }),
      ).ok,
    ).toBe(false);
    expect(
      parseCodexModelsResponse(
        JSON.stringify({ models: [{ slug: 'm', name: 'x'.repeat(129) }] }),
      ).ok,
    ).toBe(false);
    expect(
      parseCodexModelsResponse(
        JSON.stringify({ models: [{ slug: 'm\ninject', name: 'X' }] }),
      ).ok,
    ).toBe(false);
  });

  it('fails closed when the array exceeds the bounded count', () => {
    const many = Array.from({ length: MAX_DISCOVERED_MODELS + 1 }, (_, i) => ({
      slug: `m-${i}`,
      name: `M ${i}`,
    }));
    expect(parseCodexModelsResponse(JSON.stringify({ models: many })).ok).toBe(false);
  });

  it('points at the same chatgpt.com origin as the Responses API', () => {
    expect(new URL(CODEX_MODELS_URL).origin).toBe('https://chatgpt.com');
    expect(CODEX_MODELS_URL).toContain('/backend-api/codex/models');
  });
});

describe('parseXaiModelsResponse and xAI discovery (SuperGrok)', () => {
  const catalog = new Map([
    ['grok-4.6', 'Grok 4.6'],
    ['grok-4.5', 'Grok 4.5'],
    ['grok-4.3', 'Grok 4.3'],
  ]);

  it('points at the same api.x.ai origin as the model API', () => {
    expect(new URL(XAI_MODELS_URL).origin).toBe('https://api.x.ai');
    expect(XAI_MODELS_URL).toBe('https://api.x.ai/v1/models');
  });

  it('accepts an OpenAI-style {data:[{id}]} payload and resolves catalog labels', () => {
    const result = parseXaiModelsResponse(JSON.stringify({
      object: 'list',
      data: [
        { id: 'grok-4.5', object: 'model', owned_by: 'xai', created: 1 },
        { id: 'grok-4.3', object: 'model', owned_by: 'xai' },
      ],
    }), catalog);
    expect(result).toEqual({
      ok: true,
      models: [
        { id: 'grok-4.5', label: 'Grok 4.5' },
        { id: 'grok-4.3', label: 'Grok 4.3' },
      ],
    });
  });

  it('falls back to the model id when it is not in the static catalog', () => {
    const result = parseXaiModelsResponse(
      JSON.stringify({ data: [{ id: 'grok-future' }] }),
      catalog,
    );
    expect(result).toEqual({
      ok: true,
      models: [{ id: 'grok-future', label: 'grok-future' }],
    });
  });

  it('filters imagine/embedding/tts and non-grok ids, then applies the count cap', () => {
    const result = parseXaiModelsResponse(XAI_MODELS_FIXTURE, catalog);
    expect(result).toEqual({
      ok: true,
      models: [
        { id: 'grok-4.6', label: 'Grok 4.6' },
        { id: 'grok-4.5', label: 'Grok 4.5' },
        { id: 'grok-4.3', label: 'Grok 4.3' },
      ],
    });
  });

  it('drops non-grok ids and tool ids even when they carry catalog labels', () => {
    const result = parseXaiModelsResponse(
      JSON.stringify({
        data: [
          { id: 'grok-4.5' },
          { id: 'other-model' },
          { id: 'grok-2-imagine-image' },
          { id: 'grok-embedding-v1' },
          { id: 'grok-tts-2' },
          { id: 'grok-2-imagine-video' },
        ],
      }),
      catalog,
    );
    expect(result).toEqual({
      ok: true,
      models: [{ id: 'grok-4.5', label: 'Grok 4.5' }],
    });
  });

  it('fails closed when every id is filtered out as a non-conversation model', () => {
    const result = parseXaiModelsResponse(
      JSON.stringify({
        data: [
          { id: 'grok-2-imagine-image' },
          { id: 'grok-embedding-v1' },
          { id: 'grok-tts-2' },
          { id: 'not-a-grok-model' },
        ],
      }),
      catalog,
    );
    expect(result.ok).toBe(false);
  });

  it('applies the bounded count cap after filtering, not on the raw payload', () => {
    const data = [
      ...Array.from({ length: MAX_DISCOVERED_MODELS }, (_, i) => ({
        id: `grok-4.${i}`,
      })),
      // A raw array over the cap is fine as long as filtered chat ids stay <= cap.
      ...Array.from({ length: MAX_DISCOVERED_MODELS + 1 }, (_, i) => ({
        id: `grok-2-imagine-image-${i}`,
      })),
    ];
    const result = parseXaiModelsResponse(JSON.stringify({ data }), catalog);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.models).toHaveLength(MAX_DISCOVERED_MODELS);

    // More filtered chat ids than the cap fails closed.
    const tooMany = Array.from({ length: MAX_DISCOVERED_MODELS + 1 }, (_, i) => ({
      id: `grok-4.${i}`,
    }));
    expect(parseXaiModelsResponse(JSON.stringify({ data: tooMany }), catalog).ok).toBe(false);
  });

  it('fails closed on non-{data:[...]} payloads, malformed entries, and over-bounds', () => {
    expect(parseXaiModelsResponse('not json', catalog).ok).toBe(false);
    expect(parseXaiModelsResponse('[]', catalog).ok).toBe(false);
    expect(parseXaiModelsResponse('null', catalog).ok).toBe(false);
    expect(parseXaiModelsResponse(JSON.stringify({ models: [] }), catalog).ok).toBe(false);
    expect(parseXaiModelsResponse(JSON.stringify({ data: [] }), catalog).ok).toBe(false);
    expect(parseXaiModelsResponse(JSON.stringify({ data: 'x' }), catalog).ok).toBe(false);
    expect(parseXaiModelsResponse(JSON.stringify({ data: [{}] }), catalog).ok).toBe(false);
    expect(parseXaiModelsResponse(JSON.stringify({ data: [{ id: 42 }] }), catalog).ok).toBe(false);
    expect(parseXaiModelsResponse(JSON.stringify({ data: ['m'] }), catalog).ok).toBe(false);
    expect(
      parseXaiModelsResponse(JSON.stringify({ data: [{ id: 'x'.repeat(129) }] }), catalog).ok,
    ).toBe(false);
    const many = Array.from({ length: MAX_DISCOVERED_MODELS + 1 }, (_, i) => ({ id: `m-${i}` }));
    expect(parseXaiModelsResponse(JSON.stringify({ data: many }), catalog).ok).toBe(false);
  });
});

describe('runModelsDiscovery (permission re-checked redirect-locked GET)', () => {
  const catalog = new Map([['grok-4.5', 'Grok 4.5']]);
  const xaiParse = (bodyText: string) => parseXaiModelsResponse(bodyText, catalog);

  it('fetches with the exact headers and returns bounded models', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-05T00:00:00Z'));
      const getJson = vi.fn(async () => ({
        status: 200,
        bodyText: JSON.stringify({ data: [{ id: 'grok-4.5' }] }),
      }));
      const result = await runModelsDiscovery({
        url: XAI_MODELS_URL,
        headers: { Authorization: 'Bearer secret' },
        parse: xaiParse,
        hasOriginPermission: async () => true,
        getJson,
      });
      expect(result).toEqual({
        ok: true,
        models: [{ id: 'grok-4.5', label: 'Grok 4.5' }],
      });
      expect(getJson).toHaveBeenCalledWith({
        url: XAI_MODELS_URL,
        headers: { Authorization: 'Bearer secret' },
        timeoutMs: 30_000,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails closed on missing permission, transport failure, non-200, and invalid payloads', async () => {
    const denied = await runModelsDiscovery({
      url: XAI_MODELS_URL,
      headers: {},
      parse: xaiParse,
      hasOriginPermission: async () => false,
      getJson: async () => {
        throw new Error('should not be called');
      },
    });
    expect(denied).toEqual({ ok: false, error: 'origin-permission-missing' });

    const transport = await runModelsDiscovery({
      url: XAI_MODELS_URL,
      headers: {},
      parse: xaiParse,
      hasOriginPermission: async () => true,
      getJson: async () => {
        throw new Error('network');
      },
    });
    expect(transport).toEqual({ ok: false, error: 'transport-failed' });

    const unauthorized = await runModelsDiscovery({
      url: XAI_MODELS_URL,
      headers: {},
      parse: xaiParse,
      hasOriginPermission: async () => true,
      getJson: async () => ({ status: 401, bodyText: '{}' }),
    });
    expect(unauthorized).toEqual({ ok: false, error: 'unauthorized' });

    const invalid = await runModelsDiscovery({
      url: XAI_MODELS_URL,
      headers: {},
      parse: xaiParse,
      hasOriginPermission: async () => true,
      getJson: async () => ({ status: 200, bodyText: '{bad' }),
    });
    expect(invalid).toEqual({ ok: false, error: 'response-invalid' });
  });
});
