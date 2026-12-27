export const BASELINE_PATH: string;
export const SYNC_MAP_PATH: string;
export const VERSION_PATH: string;

export type SyncCategory = 'port' | 'shared' | 'planned' | 'unused';
export interface SyncCapability {
  id: string;
  name: string;
  status: 'ported' | 'planned';
  phase?: string;
  extension: string[];
  desktop: string[];
}
export interface SyncMap { capabilities: SyncCapability[] }
export interface SyncChange {
  path: string;
  change: 'added' | 'modified' | 'removed';
  category: SyncCategory;
  capability: string | null;
}
export interface SyncResult {
  changes: SyncChange[];
  staleMappings: { capability: string; path: string }[];
  counts: Record<SyncCategory, number>;
}

export function hashExtensionFiles(files: Map<string, string>): Record<string, string>;
export function classifySyncChanges(input: {
  baselineFiles: Record<string, string>;
  currentFiles: Record<string, string>;
  reached: Set<string>;
  syncMap: SyncMap;
}): SyncResult;
export function formatSyncReport(
  result: SyncResult,
  meta: {
    baselineExtensionVersion?: string;
    baselineDesktopVersion?: string;
    markedAt?: string;
    extensionVersion: string;
    desktopVersion: string;
  },
  syncMap: SyncMap,
): string;
export function runSyncCli(root: string, args: string[]): string;
export function validateSyncMap(syncMap: SyncMap, desktopFileExists: (path: string) => boolean): string[];
export function readSyncMap(root: string): SyncMap;
