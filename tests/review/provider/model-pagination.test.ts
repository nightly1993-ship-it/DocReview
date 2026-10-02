import { expect, it, vi } from 'vitest';
import { runModelsDiscovery, parseConfiguredModelsResponse } from '../../../src/review/provider/model-discovery';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import { matchesVendor, VENDOR_GROUPS } from '../../../src/review/provider/vendor-catalog';
const profile = getProviderPreset('preset-gemini')!.profile;
const row = (id: string) => ({ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] });
const input = () => ({ url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', pagination: 'google' as const, headers: {},
  parse: (body: string) => parseConfiguredModelsResponse(body, profile), hasOriginPermission: async () => true });
it('deduplicates pages and treats upstream URLs as opaque same-origin cursors', async () => {
  const getJson = vi.fn().mockResolvedValueOnce({ status: 200, bodyText: JSON.stringify({ models: [row('one')], nextPageToken: 'https://evil.invalid/cursor?key=secret' }) })
    .mockResolvedValueOnce({ status: 200, bodyText: JSON.stringify({ models: [row('one'),row('two')] }) });
  const result = await runModelsDiscovery({ ...input(), getJson });
  expect(result).toMatchObject({ ok: true, models: [{ id: 'one' },{ id: 'two' }], pageCount: 2, truncated: false });
  const next = new URL(getJson.mock.calls[1]![0].url); expect(next.origin).toBe('https://generativelanguage.googleapis.com');
  expect(next.searchParams.get('pageSize')).toBe('1000'); expect(next.searchParams.get('pageToken')).toBe('https://evil.invalid/cursor?key=secret');
});
it('stops at four pages and detects repeated cursors', async () => {
  let count = 0;
  const getJson = vi.fn(async () => ({ status: 200, bodyText: JSON.stringify({ models: [row(String(++count))], nextPageToken: String(count) }) }));
  expect(await runModelsDiscovery({ ...input(), getJson })).toMatchObject({ ok: true, pageCount: 4, truncated: true }); expect(count).toBe(4);
  getJson.mockImplementation(async () => ({ status: 200, bodyText: JSON.stringify({ models: [row('one')], nextPageToken: 'repeat' }) }));
  expect(await runModelsDiscovery({ ...input(), getJson })).toMatchObject({ ok: false, error: 'response-invalid' });
});
it('rejects credential changes between pages and bounded malformed responses', async () => {
  let checks = 0;
  const getJson = vi.fn(async () => ({ status: 200, bodyText: JSON.stringify({ models: [row('one')], nextPageToken: 'next' }) }));
  expect(await runModelsDiscovery({ ...input(), getJson, isCurrent: async () => ++checks < 3 })).toMatchObject({ ok: false, error: 'credential-changed' });
  expect(getJson).toHaveBeenCalledTimes(1);
  expect(await runModelsDiscovery({ ...input(), getJson: async () => ({ status: 200, bodyText: JSON.stringify({ models: [], nextPageToken: '\n' }) }) })).toMatchObject({ ok: false });
});
it('searches discovered model IDs and labels', () => {
  const google = VENDOR_GROUPS.find(g => g.id === 'google')!;
  expect(matchesVendor(google, 'custom preview', { 'preset-gemini': [{ id: 'future-model', label: 'Custom Preview' }] })).toBe(true);
});
