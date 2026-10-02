export interface Sample { id: string; text: string; expected: { originalText: string; suggestedTexts: string[] }[] }
export interface Dataset { synthetic: boolean; cases: Sample[] }
export interface Response { caseId: string; ok?: boolean; issues: { originalText: string; suggestedText: string }[]; elapsedMs?: number; outputTokens?: number }
export function scoreBenchmark(dataset: Dataset, responses: Response[]): Record<string, number | null>;
export function referenceResponses(dataset: Dataset): Response[];
