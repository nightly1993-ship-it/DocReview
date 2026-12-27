export function collectDesktopReach(files: Map<string, string>): Map<string, string>;
export function findDesktopBoundaryViolations(files: Map<string, string>): string[];
export function readBoundarySources(root: string): Map<string, string>;
export function assertDesktopBoundary(root: string): void;
export const repoRootFromScript: string;
