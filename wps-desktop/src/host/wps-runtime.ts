/**
 * Minimal typing of the WPS desktop JS add-in runtime (`window.wps`).
 *
 * Only the members this add-in actually uses are declared. The desktop
 * object model is synchronous (verified on WPS Mac 12.1.28496); nothing here
 * is a Promise. Kept as plain interfaces instead of a global declaration so
 * the browser-extension typecheck never sees a `wps` global.
 */

export interface WpsRange {
  readonly Text: string;
}

export interface WpsParagraphs {
  readonly Count: number;
}

export interface WpsDocument {
  readonly Content: WpsRange;
  readonly Paragraphs: WpsParagraphs;
}

export interface WpsApplication {
  readonly Build: string;
  readonly ActiveDocument: WpsDocument | null | undefined;
}

export interface WpsTaskPane {
  readonly ID: string;
  Visible: boolean;
  DockPosition: number;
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
