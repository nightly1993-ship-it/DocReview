import { maybeRefreshOAuth, type PostTokenResult } from '../auth/oauth-refresh';
import { authBindingOf, type ProviderProfile } from './provider-profile';
import type { ProviderStore, StoredCredential } from './provider-store';

/** Discovery can target an inactive account; refresh that account, never the active one. */
export async function resolveDiscoveryCredential(
  store: Pick<ProviderStore, 'getCredentialRecord' | 'updateOAuthAccess'>,
  profile: ProviderProfile,
  postToken: (url: string, body: string) => Promise<PostTokenResult>,
): Promise<StoredCredential | null> {
  const credential = await store.getCredentialRecord(profile.id);
  if (!credential || credential.binding !== authBindingOf(profile)) return null;
  if (!['oauth-pkce', 'openai-codex-device', 'xai-device'].includes(profile.authDriver)) return credential;
  const resolved = await maybeRefreshOAuth(store, profile, credential, Date.now(), postToken);
  if (!resolved) return null;
  const after = await store.getCredentialRecord(profile.id);
  return after && after.binding === credential.binding && after.value === resolved.secret
    && after.accountId === resolved.accountId ? after : null;
}
