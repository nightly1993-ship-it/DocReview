export const EXPECTED_ICON_SIZES: readonly string[];
export function readPngSize(bytes: Uint8Array, label: string): { width: number; height: number };
export function assertManifestIcons(
  manifest: { icons?: unknown },
  readIcon: (path: string) => Promise<Uint8Array>,
): Promise<void>;
