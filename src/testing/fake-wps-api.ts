/**
 * In-memory Fake WPS API for M2 read tests. Mirrors the WPS promise-returning
 * property style observed in the PoC (`Application.ActiveDocument.Content.Text`
 * are thenables). It performs no network, storage, timer, or browser work and
 * can be configured to remove a level or return a non-string / oversized /
 * throwing `Text`.
 */

export interface FakeWpsApiOptions {
  /** Value resolved from `Content.Text` (default `'test\r'`). */
  textValue?: unknown;
  /** Level to omit entirely. */
  missing?: 'api' | 'application' | 'active-document' | 'content' | 'text';
  /** Whether the traversed property values are thenables (default true). */
  activeDocumentIsThenable?: boolean;
  contentIsThenable?: boolean;
  textIsThenable?: boolean;
  /** Make `Content.Text` throw synchronously when read. */
  throwOnText?: boolean;
}

export function createFakeWpsApi(
  options: FakeWpsApiOptions = {},
): unknown {
  const {
    textValue = 'test\r',
    missing,
    activeDocumentIsThenable = true,
    contentIsThenable = true,
    textIsThenable = false,
    throwOnText = false,
  } = options;

  if (missing === 'api') return undefined;

  const asThenable = (value: unknown, thenable: boolean): unknown =>
    thenable ? Promise.resolve(value) : value;

  const makeContent = (): unknown => {
    if (missing === 'content') return undefined;
    const contentObject = {
      get Text(): unknown {
        if (throwOnText) throw new Error('fake text failure');
        return asThenable(textValue, textIsThenable);
      },
    };
    return asThenable(contentObject, contentIsThenable);
  };

  const makeActiveDocument = (): unknown => {
    if (missing === 'active-document') return undefined;
    return asThenable({ Content: makeContent() }, activeDocumentIsThenable);
  };

  if (missing === 'application') {
    return { Application: undefined };
  }

  return { Application: { ActiveDocument: makeActiveDocument() } };
}
