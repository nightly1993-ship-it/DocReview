/* global URL */
import { createServer } from 'node:http';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { API_ADAPTERS, authHeadersFor } from '../../../src/review/provider/api-adapters';
import { configuredModelsUrl, parseConfiguredModelsResponse, runModelsDiscovery } from '../../../src/review/provider/model-discovery';
import { createRedirectLockedGetJson, createRedirectLockedPostJson } from '../../../src/review/auth/redirect-locked-fetch';

it('discovers Claude models and sends the chosen ID over a real loopback HTTP connection', async () => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += String(chunk);
    requests.push({ path: req.url, authorization: req.headers.authorization, body });
    res.setHeader('Content-Type', 'application/json');
    if (req.headers.authorization !== 'Bearer synthetic-local-key') {
      res.writeHead(401).end('{"error":"unauthorized"}'); return;
    }
    if (req.url === '/v1/models') {
      res.end(JSON.stringify({ data: [{ id: 'claude-test-new' }, { id: 'gpt-unrelated' }, { id: 'claude-test-old' }] })); return;
    }
    res.end(JSON.stringify({ model: 'claude-test-new', choices: [{ message: {
      content: '{"schemaVersion":1,"issues":[]}' }, finish_reason: 'stop' }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing loopback listener');
    const profile = { ...getProviderPreset('preset-claude-local').profile, baseUrl: `http://127.0.0.1:${address.port}/v1` };
    const headers = authHeadersFor(profile, 'synthetic-local-key');
    const discover = (auth) => runModelsDiscovery({ url: configuredModelsUrl(profile), headers: auth,
      hasOriginPermission: async url => new URL(url).origin === new URL(profile.baseUrl).origin,
      getJson: createRedirectLockedGetJson(), parse: body => parseConfiguredModelsResponse(body, profile) });
    const result = await discover(headers);
    expect(result).toEqual({ ok: true, models: [{ id: 'claude-test-new', label: 'claude-test-new' }, { id: 'claude-test-old', label: 'claude-test-old' }] });
    profile.model = 'claude-test-new';
    const adapter = API_ADAPTERS[profile.api];
    const response = await createRedirectLockedPostJson()({ url: profile.baseUrl + profile.chatPath,
      headers: { ...adapter.protocolHeaders(profile), ...headers }, timeoutMs: 1000,
      body: adapter.buildReviewBody(profile, 'none', { requestId: 'synthetic-request', text: '合成测试。', locale: 'zh-CN', profile: 'official-v1' }) });
    expect(adapter.extractReview(response.bodyText)).toMatchObject({ ok: true, value: { schemaVersion: 1, issues: [] }, servedModel: profile.model });
    const sent = JSON.parse(requests[1].body);
    expect(sent.model).toBe('claude-test-new');
    expect(sent.response_format).toBeUndefined();
    expect(sent).not.toHaveProperty('requestId');
    expect(await discover(authHeadersFor(profile, 'wrong-key'))).toEqual({ ok: false, error: 'unauthorized' });
    expect(requests.map(r => r.path)).toEqual(['/v1/models', '/v1/chat/completions', '/v1/models']);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
