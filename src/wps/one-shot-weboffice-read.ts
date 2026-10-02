import type { ParagraphMetrics } from '../layout/values';

export interface WebOfficeParagraphSpan {
  start: number;
  end: number;
}

/** Format-only result returned by the OA-top WebOffice JSSDK probe. */
export type WebOfficeParagraphMetrics = Pick<
  ParagraphMetrics,
  | 'fontName'
  | 'size'
  | 'spacing'
  | 'scaling'
  | 'firstLineIndent'
  | 'lineSpacingRule'
  | 'lineSpacing'
  | 'alignment'
  | 'spaceBefore'
  | 'spaceAfter'
  | 'widowControl'
> & WebOfficeParagraphSpan;

export interface OneShotWebOfficeReadOutcome {
  ok: true;
  /** Whether the literal OA-top `WebOfficeSDK` global was present. */
  sdkPresent: boolean;
  /** Whether a ready, usable existing instance exposed Application. */
  instanceAvailable: boolean;
  /** Bounded global key that supplied a successfully read Font, when any. */
  hit?: string;
  paragraphs: readonly WebOfficeParagraphMetrics[];
}

/**
 * Read formatting through an already-created OA-top WebOffice JSSDK instance.
 *
 * This function is serialized into the OA top frame with MAIN-world
 * `executeScript`. It deliberately does not initialize the SDK, inspect
 * `tokenData`/`url`, or perform any write operation. The caller supplies only
 * bounded paragraph positions; only bounded format scalars return.
 */
export async function executeOneShotWebOfficeRead(
  spans: readonly WebOfficeParagraphSpan[],
): Promise<OneShotWebOfficeReadOutcome> {
  const globals = globalThis as {
    WebOfficeSDK?: unknown;
    webOfficeSDK?: unknown;
    wpsInstance?: unknown;
    webOfficeInstance?: unknown;
    officeInstance?: unknown;
    __wpsInstance__?: unknown;
    jssdk?: unknown;
    doccenter?: unknown;
    wpsPreview?: unknown;
    wpsOffice?: unknown;
    officeSdk?: unknown;
    wpsDoc?: unknown;
    wwo?: unknown;
    iWebOffice?: unknown;
    ecology?: unknown;
    weaver?: unknown;
    docCenter?: unknown;
    wpsClient?: unknown;
    WpsClient?: unknown;
    wps_opendoc?: unknown;
    weaverWps?: unknown;
  };

  const sdk = globals.WebOfficeSDK;
  const sdkPresent = sdk !== undefined && sdk !== null;

  const maybeAwait = async (value: unknown): Promise<unknown> => {
    if (
      value !== null &&
      typeof value === 'object' &&
      typeof (value as { then?: unknown }).then === 'function'
    ) {
      return await (value as PromiseLike<unknown>);
    }
    return value;
  };

  const isObjectLike = (value: unknown): boolean =>
    value !== null &&
    (typeof value === 'object' || typeof value === 'function');

  const validSpans: WebOfficeParagraphSpan[] = [];
  if (Array.isArray(spans)) {
    for (const candidate of spans) {
      if (validSpans.length >= 8) break;
      if (candidate === null || typeof candidate !== 'object') continue;
      const start = (candidate as { start?: unknown }).start;
      const end = (candidate as { end?: unknown }).end;
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        (start as number) < 0 ||
        (end as number) < (start as number)
      ) {
        continue;
      }
      validSpans.push({ start: start as number, end: end as number });
    }
  }

  const readProperty = (owner: unknown, key: string): unknown => {
    if (!isObjectLike(owner)) return undefined;
    try {
      return (owner as Record<string, unknown>)[key];
    } catch {
      return undefined;
    }
  };

  const resolveValue = async (
    value: unknown,
    owner: unknown,
  ): Promise<unknown> => {
    let resolved = await maybeAwait(value);
    if (typeof resolved === 'function') {
      try {
        resolved = await maybeAwait(
          (resolved as () => unknown).call(owner),
        );
      } catch {
        return undefined;
      }
    }
    return resolved;
  };

  const unwrap = async (value: unknown, depth = 0): Promise<unknown> => {
    const resolved = await resolveValue(value, undefined);
    if (
      depth >= 2 ||
      resolved === null ||
      typeof resolved !== 'object' ||
      Array.isArray(resolved)
    ) {
      return resolved;
    }
    const record = resolved as Record<string, unknown>;
    if ('Value' in record) return await unwrap(record.Value, depth + 1);
    if ('value' in record) return await unwrap(record.value, depth + 1);
    return resolved;
  };

  const readScalar = async (
    owner: unknown,
    key: string,
  ): Promise<unknown> => {
    const direct = readProperty(owner, key);
    return await resolveValue(direct, owner);
  };

  const parseString = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (
      trimmed.length === 0 ||
      trimmed.length > 64 ||
      /[\r\n]/u.test(trimmed)
    ) {
      return undefined;
    }
    return trimmed;
  };

  const parseNumber = (value: unknown): number | undefined => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > 32) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  const readString = async (
    owner: unknown,
    key: string,
  ): Promise<string | undefined> => {
    try {
      const value = await unwrap(await readScalar(owner, key));
      const direct = parseString(value);
      if (direct !== undefined) return direct;
      if (isObjectLike(value) && !Array.isArray(value)) {
        return parseString(
          await unwrap(readProperty(value, 'Name')),
        );
      }
    } catch {
      // A missing member is an absent format value, not a failed whole probe.
    }
    return undefined;
  };

  const readNumber = async (
    owner: unknown,
    key: string,
  ): Promise<number | undefined> => {
    try {
      const value = await unwrap(await readScalar(owner, key));
      const direct = parseNumber(value);
      if (direct !== undefined) return direct;
      if (isObjectLike(value) && !Array.isArray(value)) {
        const wrappedValue = parseNumber(
          await unwrap(readProperty(value, 'Value')),
        );
        if (wrappedValue !== undefined) return wrappedValue;
        return parseNumber(
          await unwrap(readProperty(value, 'Size')),
        );
      }
    } catch {
      // A missing member is an absent format value, not a failed whole probe.
    }
    return undefined;
  };

  const readBooleanOrNumber = async (
    owner: unknown,
    key: string,
  ): Promise<boolean | number | undefined> => {
    try {
      const value = await unwrap(await readScalar(owner, key));
      if (value === true || value === false) return value;
      if (value === 0 || value === 1) return value;
      return parseNumber(value);
    } catch {
      return undefined;
    }
  };

  const objectLayers = async (value: unknown): Promise<unknown[]> => {
    const layers: unknown[] = [];
    if (isObjectLike(value)) layers.push(value);
    try {
      const resolved = await maybeAwait(value);
      if (isObjectLike(resolved) && !layers.includes(resolved)) {
        layers.push(resolved);
      }
    } catch {
      // Keep the live layer if its snapshot rejects.
    }
    return layers;
  };

  const readFont = async (holder: unknown): Promise<Partial<WebOfficeParagraphMetrics>> => {
    let fontRef: unknown;
    try {
      fontRef = readProperty(holder, 'Font');
    } catch {
      return {};
    }
    const result: Partial<WebOfficeParagraphMetrics> = {};
    for (const font of await objectLayers(fontRef)) {
      const nameFarEast = await readString(font, 'NameFarEast');
      const name = await readString(font, 'Name');
      const eastAsian = await readString(font, 'EastAsian');
      const fontName = await readString(font, 'FontName');
      const size = await readNumber(font, 'Size');
      const fontSize = await readNumber(font, 'FontSize');
      const spacing = await readNumber(font, 'Spacing');
      const scaling = await readNumber(font, 'Scaling');
      const resolvedName = nameFarEast ?? name ?? eastAsian ?? fontName;
      const resolvedSize = size ?? fontSize;
      if (result.fontName === undefined && resolvedName !== undefined) {
        result.fontName = resolvedName;
      }
      if (result.size === undefined && resolvedSize !== undefined) {
        result.size = resolvedSize;
      }
      if (result.spacing === undefined && spacing !== undefined) {
        result.spacing = spacing;
      }
      if (result.scaling === undefined && scaling !== undefined) {
        result.scaling = scaling;
      }
    }
    return result;
  };

  const readParagraphFormat = async (
    holder: unknown,
    property: 'ParagraphFormat' | 'Format',
  ): Promise<Partial<WebOfficeParagraphMetrics>> => {
    const formatRef = readProperty(holder, property);
    for (const format of await objectLayers(formatRef)) {
      const result: Partial<WebOfficeParagraphMetrics> = {};
      const firstLineIndent = await readNumber(format, 'CharacterUnitFirstLineIndent');
      const lineSpacingRule = await readNumber(format, 'LineSpacingRule');
      const lineSpacing = await readNumber(format, 'LineSpacing');
      const alignment = await readNumber(format, 'Alignment');
      const spaceBefore = await readNumber(format, 'SpaceBefore');
      const spaceAfter = await readNumber(format, 'SpaceAfter');
      const widowControl = await readBooleanOrNumber(format, 'WidowControl');
      if (firstLineIndent !== undefined) result.firstLineIndent = firstLineIndent;
      if (lineSpacingRule !== undefined) result.lineSpacingRule = lineSpacingRule;
      if (lineSpacing !== undefined) result.lineSpacing = lineSpacing;
      if (alignment !== undefined) result.alignment = alignment;
      if (spaceBefore !== undefined) result.spaceBefore = spaceBefore;
      if (spaceAfter !== undefined) result.spaceAfter = spaceAfter;
      if (widowControl !== undefined) result.widowControl = widowControl;
      if (Object.keys(result).length > 0) return result;
    }
    return {};
  };

  type Candidate = { value: unknown; globalName?: string };
  const addCandidate = (
    list: Candidate[],
    candidate: unknown,
    globalName?: string,
  ): void => {
    if (
      isObjectLike(candidate) &&
      !list.some((entry) => entry.value === candidate)
    ) {
      list.push({ value: candidate, globalName });
    }
  };

  const namedGlobals: ReadonlyArray<readonly [string, unknown]> = [
    ['WebOfficeSDK', globals.WebOfficeSDK],
    ['webOfficeSDK', globals.webOfficeSDK],
    ['wpsInstance', globals.wpsInstance],
    ['webOfficeInstance', globals.webOfficeInstance],
    ['officeInstance', globals.officeInstance],
    ['__wpsInstance__', globals.__wpsInstance__],
    ['jssdk', globals.jssdk],
    ['doccenter', globals.doccenter],
    ['wpsPreview', globals.wpsPreview],
    ['wpsOffice', globals.wpsOffice],
    ['officeSdk', globals.officeSdk],
    ['wpsDoc', globals.wpsDoc],
    ['wwo', globals.wwo],
    ['iWebOffice', globals.iWebOffice],
    ['ecology', globals.ecology],
    ['weaver', globals.weaver],
    ['docCenter', globals.docCenter],
    ['wpsClient', globals.wpsClient],
    ['WpsClient', globals.WpsClient],
    ['wps_opendoc', globals.wps_opendoc],
    ['weaverWps', globals.weaverWps],
  ];

  const candidates: Candidate[] = [];
  for (const [globalName, candidate] of namedGlobals) {
    addCandidate(candidates, candidate, globalName);
  }

  // Some OA integrations keep the existing instance under an implementation
  // name. Inspect only a bounded set of matching own global keys, and only
  // retain values that expose a literal Application directly or one level
  // below. Never inspect token-bearing members or enumerate arbitrary object
  // graphs.
  let globalNames: string[] = [];
  try {
    globalNames = Object.getOwnPropertyNames(globalThis);
  } catch {
    // The bounded scan is optional when global enumeration is unavailable.
  }
  const globalNamePattern =
    /wps|office|weaver|ecology|doccenter|jssdk|weboffice|opendoc|jwps/iu;
  let inspectedGlobalNames = 0;
  for (const globalName of globalNames) {
    if (!globalNamePattern.test(globalName)) continue;
    if (inspectedGlobalNames >= 24) break;
    inspectedGlobalNames += 1;

    const value = readProperty(globalThis, globalName);
    if (!isObjectLike(value)) continue;

    if (isObjectLike(readProperty(value, 'Application'))) {
      addCandidate(candidates, value, globalName);
      continue;
    }

    let propertyNames: string[] = [];
    try {
      propertyNames = Object.getOwnPropertyNames(value);
    } catch {
      // A throwing proxy contributes no nested candidate.
    }
    for (const propertyName of propertyNames.slice(0, 24)) {
      if (propertyName === 'tokenData' || propertyName === 'url') continue;
      const holder = readProperty(value, propertyName);
      if (!isObjectLike(holder)) continue;
      if (!isObjectLike(readProperty(holder, 'Application'))) continue;
      addCandidate(candidates, holder, globalName);
      break;
    }
  }

  if (isObjectLike(sdk)) {
    const instances = readProperty(sdk, 'instances');
    let resolvedInstances: unknown;
    try {
      resolvedInstances = await maybeAwait(instances);
    } catch {
      resolvedInstances = undefined;
    }
    if (Array.isArray(resolvedInstances)) {
      // Only the documented first instance is considered; never enumerate it.
      addCandidate(candidates, resolvedInstances[0], 'WebOfficeSDK');
    }
  }

  const waitForReady = async (instance: unknown): Promise<boolean> => {
    const ready = readProperty(instance, 'ready');
    if (typeof ready !== 'function') return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), 2000);
    });
    const completion = Promise.resolve()
      .then(() => (ready as () => unknown).call(instance))
      .then(
        async () => {
          if (timer !== undefined) clearTimeout(timer);
          return true;
        },
        async () => {
          if (timer !== undefined) clearTimeout(timer);
          return false;
        },
      );
    return await Promise.race([completion, timeout]);
  };

  const readApplication = async (
    instance: unknown,
  ): Promise<{ application: unknown; instance: unknown } | null> => {
    for (const layer of await objectLayers(instance)) {
      // Do not call a ready method on the SDK namespace itself when it does
      // not expose an Application. First identify a literal existing instance;
      // then wait for that instance before using its Application chain.
      const applicationBeforeReady = readProperty(layer, 'Application');
      let hasApplication = isObjectLike(applicationBeforeReady);
      if (!hasApplication) {
        try {
          hasApplication = isObjectLike(await maybeAwait(applicationBeforeReady));
        } catch {
          hasApplication = false;
        }
      }
      if (!hasApplication || !(await waitForReady(layer))) continue;
      const applicationRef = readProperty(layer, 'Application');
      if (isObjectLike(applicationRef)) {
        return { application: applicationRef, instance: layer };
      }
      try {
        const application = await maybeAwait(applicationRef);
        if (isObjectLike(application)) {
          return { application, instance: layer };
        }
      } catch {
        // Try the next literal instance candidate.
      }
    }
    return null;
  };

  let application: unknown = null;
  let instanceAvailable = false;
  let applicationGlobalName: string | undefined;
  for (const candidate of candidates) {
    const found = await readApplication(candidate.value);
    if (found === null) continue;
    application = found.application;
    applicationGlobalName = candidate.globalName;
    instanceAvailable = true;
    break;
  }

  const output: WebOfficeParagraphMetrics[] = validSpans.map(({ start, end }) => ({
    start,
    end,
  }));
  if (!instanceAvailable || application === null) {
    return { ok: true, sdkPresent, instanceAvailable, paragraphs: output };
  }
  const validHitName =
    applicationGlobalName !== undefined &&
    /^[A-Za-z0-9_]{1,16}$/u.test(applicationGlobalName)
      ? applicationGlobalName
      : undefined;
  let hit: string | undefined;

  const applicationLayers = await objectLayers(application);
  for (const paragraph of output) {
    let range: unknown = null;
    let documentFound = false;
    for (const applicationLayer of applicationLayers) {
      const documentRef = readProperty(applicationLayer, 'ActiveDocument');
      for (const document of await objectLayers(documentRef)) {
        const rangeMethod = readProperty(document, 'Range');
        if (typeof rangeMethod !== 'function') continue;
        try {
          const candidate = (
            rangeMethod as (start: number, end: number) => unknown
          ).call(document, paragraph.start, paragraph.end);
          if (candidate !== null && candidate !== undefined) {
            range = candidate;
            documentFound = true;
            break;
          }
        } catch {
          // Try the next resolved Application/Document layer.
        }
      }
      if (documentFound) break;
    }
    if (!documentFound) continue;

    for (const rangeLayer of await objectLayers(range)) {
      const font = await readFont(rangeLayer);
      const paragraphFormat = await readParagraphFormat(
        rangeLayer,
        'ParagraphFormat',
      );
      const format = await readParagraphFormat(rangeLayer, 'Format');
      if (
        hit === undefined &&
        validHitName !== undefined &&
        (font.fontName !== undefined ||
          font.size !== undefined ||
          font.spacing !== undefined ||
          font.scaling !== undefined)
      ) {
        hit = validHitName;
      }
      Object.assign(paragraph, font, paragraphFormat, format);
      if (
        paragraph.fontName !== undefined ||
        paragraph.size !== undefined ||
        paragraph.firstLineIndent !== undefined ||
        paragraph.lineSpacingRule !== undefined ||
        paragraph.lineSpacing !== undefined ||
        paragraph.alignment !== undefined ||
        paragraph.spaceBefore !== undefined ||
        paragraph.spaceAfter !== undefined ||
        paragraph.widowControl !== undefined
      ) {
        break;
      }
    }
  }

  return {
    ok: true,
    sdkPresent,
    instanceAvailable,
    ...(hit === undefined ? {} : { hit }),
    paragraphs: output,
  };
}
