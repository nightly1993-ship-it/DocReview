import { authBindingOf, type ProviderProfile } from '../review/provider/provider-profile';

/**
 * In-memory ownership record for an unsaved API key/secret in the settings UI.
 *
 * The secret value is never stored as a bare string detached from the profile
 * it was typed for: every edit binds the typed value to `(profileId, binding,
 * editToken)`, and switching profiles, deleting, reloading to a different
 * binding, or changing endpoint/auth fields clears the value and advances
 * `editToken` synchronously so an in-flight save cannot commit a stale secret
 * to another profile.
 */
export interface SecretDraftOwner {
  readonly profileId: string;
  readonly binding: string;
  readonly editToken: number;
}

export interface SecretDraftState {
  readonly value: string;
  readonly owner: SecretDraftOwner | null;
  readonly editToken: number;
}

export interface SecretSubmission {
  readonly draftId: string;
  readonly draftBinding: string;
  readonly editToken: number;
  readonly secret: string;
  readonly hasSecret: boolean;
}

export function createSecretDraftState(): SecretDraftState {
  return { value: '', owner: null, editToken: 1 };
}

export function isSameDraftAuthTarget(
  a: ProviderProfile,
  b: ProviderProfile,
): boolean {
  return a.id === b.id && authBindingOf(a) === authBindingOf(b);
}

export function clearSecretDraftState(state: SecretDraftState): SecretDraftState {
  return { value: '', owner: null, editToken: state.editToken + 1 };
}

/**
 * Reconciles the secret input when the active draft changes or reloads.
 * Any change to profile id or auth binding (endpoint, path, protocol, auth
 * driver, key style, OAuth metadata) or an explicit `forceReset` clears the
 * unsaved secret and advances `editToken`.
 */
export function transitionSecretDraft(
  state: SecretDraftState,
  previousDraft: ProviderProfile,
  nextDraft: ProviderProfile,
  options?: { forceReset?: boolean },
): SecretDraftState {
  if (options?.forceReset === true || !isSameDraftAuthTarget(previousDraft, nextDraft)) {
    return clearSecretDraftState(state);
  }
  return state;
}

export function updateSecretDraftValue(
  state: SecretDraftState,
  value: string,
  draft: ProviderProfile,
): SecretDraftState {
  if (value.length === 0) {
    return { value: '', owner: null, editToken: state.editToken };
  }
  return {
    value,
    owner: {
      profileId: draft.id,
      binding: authBindingOf(draft),
      editToken: state.editToken,
    },
    editToken: state.editToken,
  };
}

/**
 * Returns the secret only when its recorded owner matches the currently
 * rendered draft and edit session; otherwise returns empty string.
 */
export function visibleSecretDraftValue(
  state: SecretDraftState,
  draft: ProviderProfile,
): string {
  if (state.value.length === 0 || state.owner === null) return '';
  if (
    state.owner.profileId !== draft.id ||
    state.owner.binding !== authBindingOf(draft) ||
    state.owner.editToken !== state.editToken
  ) {
    return '';
  }
  return state.value;
}

export function captureSecretSubmission(
  state: SecretDraftState,
  draft: ProviderProfile,
): { ok: true; submission: SecretSubmission } | { ok: false } {
  const draftBinding = authBindingOf(draft);
  if (state.value.trim().length === 0) {
    return {
      ok: true,
      submission: {
        draftId: draft.id,
        draftBinding,
        editToken: state.editToken,
        secret: '',
        hasSecret: false,
      },
    };
  }
  if (
    state.owner === null ||
    state.owner.profileId !== draft.id ||
    state.owner.binding !== draftBinding ||
    state.owner.editToken !== state.editToken
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    submission: {
      draftId: draft.id,
      draftBinding,
      editToken: state.editToken,
      secret: state.value,
      hasSecret: true,
    },
  };
}

export function isSecretSubmissionValid(
  submission: SecretSubmission,
  currentState: SecretDraftState,
  currentDraft: ProviderProfile,
): boolean {
  if (
    currentState.editToken !== submission.editToken ||
    currentDraft.id !== submission.draftId ||
    authBindingOf(currentDraft) !== submission.draftBinding
  ) {
    return false;
  }
  if (!submission.hasSecret) return true;
  return (
    currentState.value === submission.secret &&
    currentState.owner !== null &&
    currentState.owner.profileId === submission.draftId &&
    currentState.owner.binding === submission.draftBinding &&
    currentState.owner.editToken === submission.editToken
  );
}

/**
 * Verifies that the persisted profile returned by `providers.upsert` still
 * carries the exact auth binding of the validated draft submitted for save
 * (allowing `saved.id` to be assigned for brand-new custom profiles whose
 * draft id was empty).
 */
export function matchesSubmittedPersistedBinding(
  validatedDraft: ProviderProfile,
  savedProfile: ProviderProfile,
): boolean {
  if (validatedDraft.id.length > 0 && savedProfile.id !== validatedDraft.id) {
    return false;
  }
  return authBindingOf({ ...validatedDraft, id: savedProfile.id }) === authBindingOf(savedProfile);
}
