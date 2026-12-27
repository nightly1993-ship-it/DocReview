/**
 * Minimal typing of the WPS desktop JS add-in runtime (`window.wps`).
 *
 * Only the members this add-in actually uses are declared. The desktop
 * object model is synchronous (verified on WPS Mac 12.1.28496); nothing here
 * is a Promise. Kept as plain interfaces instead of a global declaration so
 * the browser-extension typecheck never sees a `wps` global.
 */

export interface WpsCount {
  readonly Count: number;
}

export interface WpsListFormat {
  readonly ListString: string;
}

export interface WpsParagraph {
  readonly Range: WpsRange;
}

export interface WpsParagraphs extends WpsCount {
  Item(index: number): WpsParagraph;
}

/** Mixed values read back as empty names or the wdUndefined sentinel (9999999). */
export interface WpsFont {
  readonly Name?: string;
  readonly NameFarEast?: string;
  readonly Size?: number;
  readonly Color?: number;
  readonly Bold?: number | boolean;
  readonly Italic?: number | boolean;
  readonly Underline?: number;
}

export interface WpsRange {
  Text: string;
  /** Story positions; they can differ from offsets into `Content.Text` (table cell marks, field codes). */
  readonly Start?: number;
  readonly End?: number;
  readonly Font?: WpsFont;
  readonly Fields?: WpsCount;
  readonly Tables?: WpsCount;
  readonly ContentControls?: WpsCount;
  readonly Revisions?: WpsCount;
  readonly Paragraphs?: WpsParagraphs;
  readonly ListFormat?: WpsListFormat;
  /** Moves the selection (and the view) to this range; changes no content. */
  Select?(): void;
}

export interface WpsDocument {
  readonly Content: WpsRange;
  readonly Paragraphs: WpsParagraphs;
  /** Local path or a placeholder name for unsaved documents. Compared locally only. */
  readonly FullName?: string;
  readonly TrackRevisions?: boolean;
  readonly Revisions?: WpsCount;
  Range?(start: number, end: number): WpsRange;
}

export interface WpsApplication {
  readonly Build: string;
  readonly ActiveDocument: WpsDocument | null | undefined;
}

export interface WpsTaskPane {
  readonly ID: string;
  Visible: boolean;
  DockPosition: number;
  /** Pane width (documented `TaskPane.Width`); the user can also drag the pane's left border. */
  Width?: number;
}

export interface WpsPluginStorage {
  getItem(key: string): string | null | undefined;
  setItem(key: string, value: string): void;
}

export interface WpsRuntime {
  WpsApplication(): WpsApplication;
  CreateTaskPane(url: string): WpsTaskPane;
  GetTaskPane(id: string): WpsTaskPane | null | undefined;
  readonly PluginStorage: WpsPluginStorage;
}

/** Returns the injected `wps` object, or null outside WPS (e.g. a normal browser tab). */
export function resolveWpsRuntime(scope: unknown = globalThis): WpsRuntime | null {
  const candidate = (scope as { wps?: unknown } | null | undefined)?.wps;
  if (candidate === null || typeof candidate !== 'object') return null;
  return typeof (candidate as Partial<WpsRuntime>).WpsApplication === 'function'
    ? (candidate as WpsRuntime)
    : null;
}
