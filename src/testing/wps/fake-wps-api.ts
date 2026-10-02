/**
 * In-memory Fake WPS API for read tests (M2 text path, M7 PageSetup path, and
 * M7 paragraph metrics). Mirrors the WPS promise-returning property style
 * observed in the PoC (`Application.ActiveDocument.Content.Text` are
 * thenables). It performs no network, storage, timer, or browser work and can
 * be configured to remove a level or return non-string / oversized / throwing
 * values, a set of PageSetup numeric fields, and a set of paragraphs with
 * Font / ParagraphFormat metrics.
 *
 * Paragraph Font / ParagraphFormat can be exposed either on each paragraph's
 * Range (default) or on `ActiveDocument.Range(start,end)` (`formatOnDocRange`),
 * and scalar values can be wrapped in `{ Value }` / `{ value }` objects
 * (`wrapValues`) to exercise the one-shot Value unwrapping. Optional command-
 * style paragraph setters can be configured per paragraph to accept the object
 * or positional forms exercised by M8.
 */

import type { LayoutValues } from '../../layout/values';

/** Maps camelCase LayoutValues keys to the real WPS PascalCase property names. */
const PAGE_SETUP_KEY_MAP: Readonly<Record<keyof LayoutValues, string>> = {
  pageWidth: 'PageWidth',
  pageHeight: 'PageHeight',
  topMargin: 'TopMargin',
  bottomMargin: 'BottomMargin',
  leftMargin: 'LeftMargin',
  rightMargin: 'RightMargin',
};

/** One fake paragraph; every field is optional and each resolves as a thenable. */
export type FakeAlignmentSetterStyle =
  | 'alignment-object'
  | 'value-object'
  | 'positional';
export type FakeLineSpacingSetterStyle =
  | 'value-object'
  | 'value-rule-object'
  | 'positional';

export interface FakeAlignmentAssignment {
  layer: 'live' | 'snapshot';
  value: unknown;
}

export interface FakeSelectionRange {
  start: number;
  end: number;
}

export interface FakeParagraphFormatAssignment {
  layer: 'live' | 'snapshot';
  property: string;
  value: unknown;
}

export interface FakePageSetupAssignment {
  property: keyof LayoutValues;
  value: unknown;
}

export interface FakeParagraphInput {
  /** Range.Text (default `'段落'`). */
  text?: unknown;
  /** Start/End offsets for the paragraph Range (default computed sequentially). */
  start?: number;
  end?: number;
  nameFarEast?: unknown;
  fontName?: unknown;
  size?: unknown;
  spacing?: unknown;
  scaling?: unknown;
  firstLineIndent?: unknown;
  lineSpacingRule?: unknown;
  lineSpacing?: unknown;
  alignment?: unknown;
  /** Records Alignment property assignments made through each fake layer. */
  alignmentAssignments?: FakeAlignmentAssignment[];
  /** Records Selection.ParagraphFormat Alignment assignments separately. */
  selectionAlignmentAssignments?: FakeAlignmentAssignment[];
  /** Records all paragraph-format writes in order for apply tests. */
  paragraphFormatAssignments?: FakeParagraphFormatAssignment[];
  /** Records Selection.ParagraphFormat writes in order for apply tests. */
  selectionParagraphFormatAssignments?: FakeParagraphFormatAssignment[];
  /** Records Text and format writes in one sequence for ordering assertions. */
  writeLog?: string[];
  /** Make a paragraph Text setter a no-op to exercise post-write verification. */
  textWriteNoop?: boolean;
  /** Optional Range.InsertBefore hook. */
  insertBefore?: (text: string) => void;
  /** Optional Range.InsertParagraphBefore hook. */
  insertParagraphBefore?: () => void;
  /** Marks the paragraph as living inside a table (Tables/Information signals). */
  inTable?: boolean;
  spaceBefore?: unknown;
  spaceAfter?: unknown;
  spaceBeforeAuto?: unknown;
  spaceAfterAuto?: unknown;
  lineUnitBefore?: unknown;
  lineUnitAfter?: unknown;
  widowControl?: unknown;
  /** Optional legacy command-style SetAlignment contract used by apply tests. */
  alignmentSetter?: FakeAlignmentSetterStyle;
  /** Optional command-style SetFixedLineSpacing contract used by apply tests. */
  lineSpacingSetter?: FakeLineSpacingSetterStyle;
}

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
  /** Optional PageSetup numeric fields on Document.PageSetup. */
  pageSetup?: Partial<LayoutValues>;
  /** Records PageSetup property assignments made through the fake. */
  pageSetupAssignments?: FakePageSetupAssignment[];
  /** Optional values returned by PageSetup reads after a write (for mismatch tests). */
  pageSetupReadback?: Partial<LayoutValues>;
  /** Expose ActiveWindow.Selection for one-shot apply tests. */
  selection?: boolean;
  /** Font object exposed on the fake Selection (for story-default tests). */
  selectionFont?: Record<string, unknown>;
  /** Records Selection.WholeStory() calls made through the fake. */
  selectionWholeStoryCalls?: unknown[];
  /** Record ranges selected through fake Range.Select(). */
  selectionRanges?: FakeSelectionRange[];
  /** Make fake Range.Select() throw, exercising the guarded fallback. */
  selectionSelectFails?: boolean;
  /**
   * Optional PageSetup numeric fields (thenable) on the WPS WebOffice path
   * Sections.Item(1).PageSetup. When set, `Sections` is exposed with an
   * `Item` method that only accepts the constant index 1.
   */
  sectionsPageSetup?: Partial<LayoutValues>;
  /** Number of `Sections.Item(i)` entries when `sectionsPageSetup` is set (default 1). */
  sectionsCount?: number;
  /** Omit the Document.PageSetup object entirely even when `pageSetup` is set. */
  omitPageSetup?: boolean;
  /**
   * Paragraphs exposed via Content.Paragraphs (thenable Count + Item(i).Range).
   * When set, `Content` also exposes a `Paragraphs` object. Omit for the
   * legacy PageSetup-only tests (no paragraphs are read then).
   */
  paragraphs?: readonly FakeParagraphInput[];
  /**
   * When true, each paragraph.Range exposes only Text/Start/End; Font and
   * ParagraphFormat are exposed on ActiveDocument.Range(start,end) instead.
   */
  formatOnDocRange?: boolean;
  /** When true, paragraph Range omits Start/End so apply must rewrite Text. */
  omitRangeOffsets?: boolean;
  /** Document-level Tables collection; each entry records AutoFitBehavior. */
  tables?: Array<{ autoFitCalls?: unknown[]; font?: Record<string, unknown> }>;
  /** Wrap scalar paragraph field values as `{ Value: ... }` objects. */
  wrapValues?: boolean;
  /** Optional document-wide Content.Font read-only fallback object/string. */
  contentFont?: unknown;
  /** Optional document-wide Content.ParagraphFormat read-only fallback. */
  contentParagraphFormat?: unknown;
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
    pageSetup,
    pageSetupAssignments,
    pageSetupReadback,
    selection = false,
    selectionFont,
    selectionWholeStoryCalls,
    selectionRanges,
    selectionSelectFails = false,
    sectionsPageSetup,
    sectionsCount = 1,
    omitPageSetup = false,
    paragraphs,
    formatOnDocRange = false,
    omitRangeOffsets = false,
    tables,
    wrapValues = false,
    contentFont,
    contentParagraphFormat,
  } = options;

  if (missing === 'api') return undefined;

  const asThenable = (value: unknown, thenable: boolean): unknown =>
    thenable ? Promise.resolve(value) : value;

  const maybeWrap = (value: unknown): unknown => {
    if (!wrapValues) return value;
    if (
      typeof value === 'number' ||
      typeof value === 'string' ||
      typeof value === 'boolean'
    ) {
      return { Value: value };
    }
    return value;
  };

  const buildPageSetup = (values?: Partial<LayoutValues>): unknown => {
    if (values === undefined) return undefined;
    // Expose PascalCase names real WPS/Word use; options still take camelCase
    // LayoutValues for readability. The live layer resolves to a separate
    // snapshot while both layers share state, so assignment and read-back are
    // observable in the same way as the OA bridge.
    const state: Partial<LayoutValues> = { ...values };
    const marginKeys = [
      'topMargin',
      'bottomMargin',
      'leftMargin',
      'rightMargin',
    ] as const;
    const keys = [
      'pageWidth',
      'pageHeight',
      ...marginKeys,
    ] as const;
    const buildLayer = (): Record<string, unknown> => {
      const setup: Record<string, unknown> = {};
      for (const key of keys) {
        const pascalKey = PAGE_SETUP_KEY_MAP[key];
        Object.defineProperty(setup, pascalKey, {
          get: () => {
            const override = pageSetupReadback?.[key];
            const value =
              Object.hasOwn(pageSetupReadback ?? {}, key) ? override : state[key];
            return asThenable(value, true);
          },
          set: (value: unknown) => {
            pageSetupAssignments?.push({ property: key, value });
            state[key] = typeof value === 'number' ? value : undefined;
          },
          enumerable: true,
          configurable: true,
        });
      }
      return setup;
    };
    const snapshot = buildLayer();
    const live = buildLayer();
    Object.defineProperty(live, 'then', {
      value: (resolve: (value: unknown) => void): void => {
        resolve(snapshot);
      },
      enumerable: false,
    });
    return live;
  };

  const defineField = (
    target: Record<string, unknown>,
    key: string,
    value: unknown,
  ): void => {
    if (value === undefined) return;
    Object.defineProperty(target, key, {
      get: () => asThenable(maybeWrap(value), true),
      enumerable: true,
    });
  };

  const buildFontObject = (input: FakeParagraphInput): Record<string, unknown> => {
    const font: Record<string, unknown> = {};
    const defineFontField = (
      key: string,
      read: () => unknown,
      write: (value: unknown) => void,
    ): void => {
      defineMutableField(font, key, read, (value) => {
        input.writeLog?.push(key);
        write(value);
      });
    };
    if (input.nameFarEast !== undefined) {
      defineFontField(
        'NameFarEast',
        () => input.nameFarEast,
        (value) => { input.nameFarEast = value; },
      );
    }
    if (input.fontName !== undefined) {
      defineFontField(
        'Name',
        () => input.fontName,
        (value) => { input.fontName = value; },
      );
    }
    if (input.size !== undefined) {
      defineFontField(
        'Size',
        () => input.size,
        (value) => { input.size = value; },
      );
    }
    if (input.spacing !== undefined) {
      defineFontField(
        'Spacing',
        () => input.spacing,
        (value) => { input.spacing = value; },
      );
    }
    if (input.scaling !== undefined) {
      defineFontField(
        'Scaling',
        () => input.scaling,
        (value) => { input.scaling = value; },
      );
    }
    return font;
  };

  const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

  const defineMutableField = (
    target: Record<string, unknown>,
    key: string,
    read: () => unknown,
    write: (value: unknown) => void,
  ): void => {
    Object.defineProperty(target, key, {
      get: () => asThenable(maybeWrap(read()), true),
      set: (value: unknown) => write(value),
      enumerable: true,
      configurable: true,
    });
  };

  const buildParagraphFormatObject = (
    input: FakeParagraphInput,
    layer: 'live' | 'snapshot',
    selectionFormat = false,
  ): Record<string, unknown> => {
    const paragraphFormat: Record<string, unknown> = {};
    const recordAssignment = (property: string, value: unknown): void => {
      const assignments = selectionFormat
        ? input.selectionParagraphFormatAssignments
        : input.paragraphFormatAssignments;
      assignments?.push({ layer, property, value });
    };
    if (input.paragraphFormatAssignments !== undefined) {
      defineMutableField(
        paragraphFormat,
        'CharacterUnitFirstLineIndent',
        () => input.firstLineIndent,
        (value) => {
          recordAssignment('CharacterUnitFirstLineIndent', value);
          input.writeLog?.push('CharacterUnitFirstLineIndent');
          input.firstLineIndent = value;
        },
      );
    } else {
      defineField(
        paragraphFormat,
        'CharacterUnitFirstLineIndent',
        input.firstLineIndent,
      );
    }
    if (input.lineSpacingSetter !== undefined) {
      defineMutableField(
        paragraphFormat,
        'LineSpacingRule',
        () => input.lineSpacingRule,
        (value) => {
          recordAssignment('LineSpacingRule', value);
          input.writeLog?.push('LineSpacingRule');
          input.lineSpacingRule = value;
        },
      );
    } else {
      defineField(paragraphFormat, 'LineSpacingRule', input.lineSpacingRule);
    }
    if (input.lineSpacingSetter !== undefined) {
      defineMutableField(
        paragraphFormat,
        'LineSpacing',
        () => input.lineSpacing,
        (value) => {
          recordAssignment('LineSpacing', value);
          input.writeLog?.push('LineSpacing');
          input.lineSpacing = value;
        },
      );
    } else {
      defineField(paragraphFormat, 'LineSpacing', input.lineSpacing);
    }
    if (
      input.alignment !== undefined ||
      input.alignmentSetter !== undefined ||
      input.alignmentAssignments !== undefined ||
      input.paragraphFormatAssignments !== undefined ||
      selectionFormat
    ) {
      defineMutableField(
        paragraphFormat,
        'Alignment',
        () => input.alignment,
        (value) => {
          const assignments = selectionFormat
            ? input.selectionAlignmentAssignments
            : input.alignmentAssignments;
          assignments?.push({ layer, value });
          recordAssignment('Alignment', value);
          input.writeLog?.push('Alignment');
          input.alignment = value;
        },
      );
    }
    if (input.paragraphFormatAssignments !== undefined && !selectionFormat) {
      defineMutableField(
        paragraphFormat,
        'SpaceBefore',
        () => input.spaceBefore,
        (value) => {
          recordAssignment('SpaceBefore', value);
          input.writeLog?.push('SpaceBefore');
          input.spaceBefore = value;
        },
      );
      defineMutableField(
        paragraphFormat,
        'SpaceAfter',
        () => input.spaceAfter,
        (value) => {
          recordAssignment('SpaceAfter', value);
          input.writeLog?.push('SpaceAfter');
          input.spaceAfter = value;
        },
      );
      defineMutableField(
        paragraphFormat,
        'SpaceBeforeAuto',
        () => input.spaceBeforeAuto,
        (value) => {
          recordAssignment('SpaceBeforeAuto', value);
          input.writeLog?.push('SpaceBeforeAuto');
          input.spaceBeforeAuto = value;
        },
      );
      defineMutableField(
        paragraphFormat,
        'SpaceAfterAuto',
        () => input.spaceAfterAuto,
        (value) => {
          recordAssignment('SpaceAfterAuto', value);
          input.writeLog?.push('SpaceAfterAuto');
          input.spaceAfterAuto = value;
        },
      );
      defineMutableField(
        paragraphFormat,
        'LineUnitBefore',
        () => input.lineUnitBefore,
        (value) => {
          recordAssignment('LineUnitBefore', value);
          input.writeLog?.push('LineUnitBefore');
          input.lineUnitBefore = value;
        },
      );
      defineMutableField(
        paragraphFormat,
        'LineUnitAfter',
        () => input.lineUnitAfter,
        (value) => {
          recordAssignment('LineUnitAfter', value);
          input.writeLog?.push('LineUnitAfter');
          input.lineUnitAfter = value;
        },
      );
      defineMutableField(
        paragraphFormat,
        'Spacing',
        () => undefined,
        (value) => {
          recordAssignment('Spacing', value);
          input.writeLog?.push('Spacing');
        },
      );
      defineMutableField(
        paragraphFormat,
        'WidowControl',
        () => input.widowControl,
        (value) => {
          recordAssignment('WidowControl', value);
          input.writeLog?.push('WidowControl');
          input.widowControl = value;
        },
      );
    } else {
      defineField(paragraphFormat, 'SpaceBefore', input.spaceBefore);
      defineField(paragraphFormat, 'SpaceAfter', input.spaceAfter);
      defineField(paragraphFormat, 'SpaceBeforeAuto', input.spaceBeforeAuto);
      defineField(paragraphFormat, 'SpaceAfterAuto', input.spaceAfterAuto);
      defineField(paragraphFormat, 'LineUnitBefore', input.lineUnitBefore);
      defineField(paragraphFormat, 'LineUnitAfter', input.lineUnitAfter);
      defineField(paragraphFormat, 'WidowControl', input.widowControl);
    }

    if (input.alignmentSetter !== undefined) {
      paragraphFormat.SetAlignment = (...args: unknown[]): void => {
        const mode = input.alignmentSetter;
        if (mode === 'alignment-object') {
          const candidate = args[0];
          if (
            args.length !== 1 ||
            !isRecord(candidate) ||
            typeof candidate.Alignment !== 'number' ||
            !Number.isFinite(candidate.Alignment)
          ) {
            throw new Error('fake SetAlignment expects { Alignment }');
          }
          input.alignment = candidate.Alignment;
          return;
        }
        if (mode === 'value-object') {
          const candidate = args[0];
          if (
            args.length !== 1 ||
            !isRecord(candidate) ||
            typeof candidate.Value !== 'number' ||
            !Number.isFinite(candidate.Value)
          ) {
            throw new Error('fake SetAlignment expects { Value }');
          }
          input.alignment = candidate.Value;
          return;
        }
        if (
          args.length !== 1 ||
          typeof args[0] !== 'number' ||
          !Number.isFinite(args[0])
        ) {
          throw new Error('fake SetAlignment expects positional value');
        }
        input.alignment = args[0];
      };
    }

    if (input.lineSpacingSetter !== undefined) {
      paragraphFormat.SetFixedLineSpacing = (...args: unknown[]): void => {
        const mode = input.lineSpacingSetter;
        const candidate = args[0];
        if (mode === 'value-object' || mode === 'value-rule-object') {
          if (
            args.length !== 1 ||
            !isRecord(candidate) ||
            typeof candidate.Value !== 'number' ||
            !Number.isFinite(candidate.Value) ||
            (mode === 'value-rule-object' &&
              (typeof candidate.Rule !== 'number' || !Number.isFinite(candidate.Rule)))
          ) {
            throw new Error(
              mode === 'value-object'
                ? 'fake SetFixedLineSpacing expects { Value }'
                : 'fake SetFixedLineSpacing expects { Value, Rule }',
            );
          }
          recordAssignment('SetFixedLineSpacing', args);
          input.lineSpacing = candidate.Value;
          if (mode === 'value-rule-object') input.lineSpacingRule = candidate.Rule;
          return;
        }
        if (
          args.length !== 2 ||
          typeof args[0] !== 'number' ||
          !Number.isFinite(args[0]) ||
          typeof args[1] !== 'number' ||
          !Number.isFinite(args[1])
        ) {
          throw new Error('fake SetFixedLineSpacing expects positional values');
        }
        recordAssignment('SetFixedLineSpacing', args);
        input.lineSpacing = args[0];
        input.lineSpacingRule = args[1];
      };
    }
    return paragraphFormat;
  };

  const buildParagraphFormatProxy = (
    input: FakeParagraphInput,
    selectionFormat = false,
  ): Record<string, unknown> => {
    const snapshot = buildParagraphFormatObject(input, 'snapshot', selectionFormat);
    const live = buildParagraphFormatObject(input, 'live', selectionFormat);
    Object.defineProperty(live, 'then', {
      value: (resolve: (value: unknown) => void): void => {
        resolve(snapshot);
      },
      enumerable: false,
    });
    return live;
  };

  type FakeParagraphEntry = {
    input: FakeParagraphInput;
    start: number;
    end: number;
  };
  let selectedParagraph: FakeParagraphEntry | undefined;

  const selectParagraph = (
    input: FakeParagraphInput,
    start: number,
    end: number,
  ): void => {
    if (selectionSelectFails) throw new Error('fake Select failed');
    selectedParagraph = { input, start, end };
    selectionRanges?.push({ start, end });
  };

  const buildSelectionParagraphFormatProxy = (): Record<string, unknown> | undefined =>
    selectedParagraph === undefined
      ? undefined
      : buildParagraphFormatProxy(selectedParagraph.input, true);

  // Paragraph metrics live on the per-paragraph Range (default) or on the
  // document-level Range(start,end) when formatOnDocRange is set. The document
  // range always exposes Text so guarded leading-space deletion can be tested.
  const makeRange = (
    input: FakeParagraphInput,
    start: number,
    end: number,
  ): unknown => {
    const range: Record<string, unknown> = {};
    Object.defineProperty(range, 'Text', {
      get: () => asThenable(input.text ?? '段落', true),
      set: (value: unknown) => {
        input.writeLog?.push('Text');
        if (!input.textWriteNoop) input.text = value;
      },
      enumerable: true,
      configurable: true,
    });
    if (!omitRangeOffsets) {
      Object.defineProperty(range, 'Start', {
        get: () => asThenable(start, true),
        enumerable: true,
      });
      Object.defineProperty(range, 'End', {
        get: () => asThenable(end, true),
        enumerable: true,
      });
    }
    if (selection) {
      Object.defineProperty(range, 'Select', {
        value: () => selectParagraph(input, start, end),
        enumerable: true,
      });
    }
    if (input.insertBefore !== undefined) {
      Object.defineProperty(range, 'InsertBefore', {
        value: input.insertBefore,
        enumerable: true,
      });
    }
    if (input.insertParagraphBefore !== undefined) {
      Object.defineProperty(range, 'InsertParagraphBefore', {
        value: input.insertParagraphBefore,
        enumerable: true,
      });
    }
    if (input.inTable !== undefined) {
      Object.defineProperty(range, 'Information', {
        value: (param: unknown): unknown => {
          if (
            isRecord(param) &&
            (param as { Type?: unknown }).Type === 12
          ) {
            return asThenable(input.inTable, true);
          }
          return asThenable(undefined, true);
        },
        enumerable: true,
      });
      if (input.inTable) {
        Object.defineProperty(range, 'Tables', {
          get: () => asThenable({ Count: asThenable(1, true) }, true),
          enumerable: true,
        });
      }
    }
    if (formatOnDocRange) return asThenable(range, true);

    const font = buildFontObject(input);
    if (Object.keys(font).length > 0) {
      Object.defineProperty(range, 'Font', {
        get: () => asThenable(font, true),
        enumerable: true,
      });
    }
    const paragraphFormat = buildParagraphFormatProxy(input);
    if (Object.keys(paragraphFormat).length > 0) {
      Object.defineProperty(range, 'ParagraphFormat', {
        get: () => paragraphFormat,
        enumerable: true,
      });
    }
    return asThenable(range, true);
  };

  const makeDocRange = (
    input: FakeParagraphInput,
    paragraphStart: number,
    paragraphEnd: number,
    rangeStart = paragraphStart,
    rangeEnd = paragraphEnd,
    includeFormats = formatOnDocRange,
  ): unknown => {
    const range: Record<string, unknown> = {};
    const paragraphText = (): string =>
      typeof input.text === 'string' ? input.text : '';
    Object.defineProperty(range, 'Text', {
      get: () => {
        const text = paragraphText();
        const localStart = Math.max(0, rangeStart - paragraphStart);
        const localEnd = Math.min(
          Math.max(localStart, rangeEnd - paragraphStart),
          text.length,
        );
        return asThenable(text.slice(localStart, localEnd), true);
      },
      set: (value: unknown) => {
        if (typeof value !== 'string') return;
        input.writeLog?.push('Text');
        if (input.textWriteNoop) return;
        const text = paragraphText();
        const localStart = Math.max(0, rangeStart - paragraphStart);
        const localEnd = Math.min(
          Math.max(localStart, rangeEnd - paragraphStart),
          text.length,
        );
        input.text = text.slice(0, localStart) + value + text.slice(localEnd);
      },
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(range, 'Start', {
      get: () => asThenable(rangeStart, true),
      enumerable: true,
    });
    Object.defineProperty(range, 'End', {
      get: () => asThenable(rangeEnd, true),
      enumerable: true,
    });
    if (selection) {
      Object.defineProperty(range, 'Select', {
        value: () => selectParagraph(input, rangeStart, rangeEnd),
        enumerable: true,
      });
    }
    if (includeFormats) {
      const font = buildFontObject(input);
      if (Object.keys(font).length > 0) {
        Object.defineProperty(range, 'Font', {
          get: () => asThenable(font, true),
          enumerable: true,
        });
      }
      const paragraphFormat = buildParagraphFormatProxy(input);
      if (Object.keys(paragraphFormat).length > 0) {
        Object.defineProperty(range, 'ParagraphFormat', {
          get: () => paragraphFormat,
          enumerable: true,
        });
      }
    }
    return asThenable(range, true);
  };

  // Populated by makeParagraphs; consumed by the ActiveDocument.Range method
  // and the fake ActiveWindow.Selection.SetRange fallback.
  let paragraphEntries: FakeParagraphEntry[] = [];

  const makeParagraphs = (): unknown => {
    if (paragraphs === undefined || paragraphs.length === 0) return undefined;
    let cursor = 0;
    paragraphEntries = paragraphs.map((input) => {
      const textLength =
        typeof input.text === 'string'
          ? input.text.replace(/\r/gu, '').length
          : 4;
      const start = input.start ?? cursor;
      const end = input.end ?? start + Math.max(textLength, 1);
      cursor = end + 1;
      return { input, start, end };
    });
    const list = paragraphEntries.map((entry) =>
      makeRange(entry.input, entry.start, entry.end),
    );
    const proxy = {
      get Count(): unknown {
        return asThenable(list.length, true);
      },
      Item: (index: unknown): unknown => {
        const numberIndex = typeof index === 'number' ? index : Number(index);
        if (
          !Number.isInteger(numberIndex) ||
          numberIndex < 1 ||
          numberIndex > list.length
        ) {
          throw new Error('paragraph index out of range');
        }
        return asThenable({ Range: list[numberIndex - 1] }, true);
      },
    };
    return asThenable(proxy, true);
  };

  const makeSelection = (): Record<string, unknown> => {
    const selectionHolder: Record<string, unknown> = {};
    if (selectionFont !== undefined) {
      Object.defineProperty(selectionHolder, 'Font', {
        get: () => selectionFont,
        enumerable: true,
      });
    }
    Object.defineProperty(selectionHolder, 'WholeStory', {
      value: (): void => {
        selectionWholeStoryCalls?.push(1);
      },
      enumerable: true,
    });
    Object.defineProperty(selectionHolder, 'ParagraphFormat', {
      get: () => buildSelectionParagraphFormatProxy(),
      enumerable: true,
    });
    Object.defineProperty(selectionHolder, 'SetRange', {
      value: (start: unknown, end: unknown): void => {
        const rangeStart = typeof start === 'number' ? start : Number(start);
        const rangeEnd = typeof end === 'number' ? end : Number(end);
        const entry = paragraphEntries.find(
          (candidate) =>
            candidate.start <= rangeStart && candidate.end >= rangeEnd,
        );
        if (entry === undefined) throw new Error('fake selection range missing');
        selectParagraph(entry.input, rangeStart, rangeEnd);
      },
      enumerable: true,
    });
    return selectionHolder;
  };

  const makeContent = (): unknown => {
    if (missing === 'content') return undefined;
    const contentObject: Record<string, unknown> = {};
    Object.defineProperty(contentObject, 'Text', {
      get: () => {
        if (throwOnText) throw new Error('fake text failure');
        return asThenable(textValue, textIsThenable);
      },
      enumerable: true,
    });
    if (contentFont !== undefined) {
      Object.defineProperty(contentObject, 'Font', {
        get: () => asThenable(contentFont, true),
        enumerable: true,
      });
    }
    if (contentParagraphFormat !== undefined) {
      Object.defineProperty(contentObject, 'ParagraphFormat', {
        get: () => asThenable(contentParagraphFormat, true),
        enumerable: true,
      });
    }
    const paragraphsProxy = makeParagraphs();
    if (paragraphsProxy !== undefined) {
      Object.defineProperty(contentObject, 'Paragraphs', {
        get: () => asThenable(paragraphsProxy, true),
        enumerable: true,
      });
    }
    return asThenable(contentObject, contentIsThenable);
  };

  const makeSections = (): unknown => {
    if (sectionsPageSetup === undefined) return undefined;
    const count = Number.isInteger(sectionsCount)
      ? Math.min(Math.max(sectionsCount, 1), 20)
      : 1;
    const setups = Array.from({ length: count }, () =>
      buildPageSetup(sectionsPageSetup),
    );
    const sections = {
      Count: asThenable(count, true),
      Item: (index: unknown): unknown => {
        const numberIndex = typeof index === 'number' ? index : Number(index);
        const sectionSetup = setups[numberIndex - 1];
        if (sectionSetup === undefined) {
          throw new Error('unexpected section index');
        }
        const section: Record<string, unknown> = {};
        Object.defineProperty(section, 'PageSetup', {
          get: () => sectionSetup,
          enumerable: true,
        });
        return asThenable(section, true);
      },
    };
    return asThenable(sections, true);
  };

  const makeTables = (): unknown => {
    if (tables === undefined) return undefined;
    const collection: Record<string, unknown> = {
      Count: asThenable(tables.length, true),
      Item: (index: unknown): unknown => {
        const i = typeof index === 'number' ? index : Number(index);
        const entry = tables[i - 1];
        if (entry === undefined) throw new Error('unexpected table index');
        const table: Record<string, unknown> = {
          AutoFitBehavior: (...args: unknown[]): void => {
            entry.autoFitCalls?.push(args);
          },
          Range: {
            Font: entry.font ?? {},
          },
        };
        return asThenable(table, true);
      },
    };
    return asThenable(collection, true);
  };

  const selectionHolder = selection ? makeSelection() : undefined;

  const makeActiveDocument = (): unknown => {
    if (missing === 'active-document') return undefined;
    const doc: Record<string, unknown> = { Content: makeContent() };
    const tablesCollection = makeTables();
    if (tablesCollection !== undefined) {
      Object.defineProperty(doc, 'Tables', {
        value: tablesCollection,
        enumerable: true,
      });
    }
    if (selectionHolder !== undefined) {
      Object.defineProperty(doc, 'ActiveWindow', {
        value: { Selection: selectionHolder },
        enumerable: true,
      });
    }
    const setup = buildPageSetup(omitPageSetup ? undefined : pageSetup);
    if (setup !== undefined) {
      Object.defineProperty(doc, 'PageSetup', {
        get: () => setup,
        enumerable: true,
      });
    }
    const sections = makeSections();
    if (sections !== undefined) {
      Object.defineProperty(doc, 'Sections', {
        get: () => asThenable(sections, true),
        enumerable: true,
      });
    }
    // Expose Range(start,end) for guarded text-subrange deletion as well as
    // the document-level format fallback, regardless of formatOnDocRange.
    Object.defineProperty(doc, 'Range', {
      value: (start: unknown, end: unknown): unknown => {
        const s = typeof start === 'number' ? start : Number(start);
        const e = typeof end === 'number' ? end : Number(end);
        const entry = paragraphEntries.find(
          (item) =>
            Number.isFinite(item.start) &&
            Number.isFinite(item.end) &&
            Math.floor(item.start) <= s &&
            Math.floor(item.end) >= e,
        );
        if (entry === undefined) return asThenable(undefined, true);
        return makeDocRange(entry.input, entry.start, entry.end, s, e);
      },
      enumerable: true,
    });
    return asThenable(doc, activeDocumentIsThenable);
  };

  if (missing === 'application') {
    return { Application: undefined };
  }

  const activeDocument = makeActiveDocument();
  const application: Record<string, unknown> = {
    ActiveDocument: activeDocument,
  };
  if (selectionHolder !== undefined) {
    Object.defineProperty(application, 'ActiveWindow', {
      value: { Selection: selectionHolder },
      enumerable: true,
    });
  }
  return { Application: application };
}
