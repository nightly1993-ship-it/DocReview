/**
 * Page-lifetime DocumentSession (ADR-003). A session belongs to the page: it
 * is created in the top frame, holds the local raw snapshot, the line-ending
 * normalized snapshot, and the local fingerprint, and is never persisted or
 * recovered across page/frame reloads. Raw Gateway text never enters this
 * session; only locally read WPS text does.
 *
 * Reads are generation-guarded: `acceptRawText` computes normalization and the
 * fingerprint in local variables first and commits atomically only when the
 * captured generation still matches the current one, so an older read's
 * success or failure can never overwrite a newer read (or one that was closed
 * or invalidated).
 */

import type { DocumentSessionId } from '../domain/review';
import { createSecureRandomId } from '../wps/secure-id';
import type { ReadOutcomeErrorCode } from '../wps/read-protocol';
import { fingerprintRawText } from './fingerprint';
import { normalizeLineEndings } from './normalizer';

/** Sidebar preview cap in UTF-16 code units. */
export const MAX_PREVIEW_CHARS = 200;

export type DocumentReadErrorCode = ReadOutcomeErrorCode;

export type DocumentSessionStatus = 'reading' | 'ready' | 'failed';

export interface DocumentSessionSnapshot {
  id: DocumentSessionId;
  status: DocumentSessionStatus;
  rawText: string | null;
  normalizedText: string | null;
  fingerprint: string | null;
  charCount: number | null;
  preview: string | null;
  errorCode: DocumentReadErrorCode | null;
}

export class DocumentSession {
  private status: DocumentSessionStatus = 'reading';
  private rawText: string | null = null;
  private normalizedText: string | null = null;
  private fingerprint: string | null = null;
  private errorCode: DocumentReadErrorCode | null = null;
  private generation = 0;
  private readonly fingerprintText: (text: string) => Promise<string>;

  /** Local, page-lifetime session id; never leaves the page. */
  readonly id: DocumentSessionId = createSecureRandomId() as DocumentSessionId;

  constructor(
    fingerprintText: (text: string) => Promise<string> = fingerprintRawText,
  ) {
    this.fingerprintText = fingerprintText;
  }

  snapshot(): DocumentSessionSnapshot {
    return {
      id: this.id,
      status: this.status,
      rawText: this.rawText,
      normalizedText: this.normalizedText,
      fingerprint: this.fingerprint,
      charCount: this.normalizedText === null ? null : this.normalizedText.length,
      preview:
        this.normalizedText === null
          ? null
          : this.normalizedText.slice(0, MAX_PREVIEW_CHARS),
      errorCode: this.errorCode,
    };
  }

  /** Resets the session for a fresh read of the same page-lifetime document. */
  startReading(): void {
    this.generation += 1;
    this.status = 'reading';
    this.rawText = null;
    this.normalizedText = null;
    this.fingerprint = null;
    this.errorCode = null;
  }

  /**
   * Invalidates any in-flight read (e.g. sidebar close, content-script
   * invalidation, or a detected frame lifecycle change). Bumps the generation
   * so a pending fingerprint commit or failure becomes a no-op, and leaves the
   * session in a terminal failed state with the given error code.
   */
  invalidate(errorCode: DocumentReadErrorCode = 'unknown'): void {
    this.generation += 1;
    this.status = 'failed';
    this.rawText = null;
    this.normalizedText = null;
    this.fingerprint = null;
    this.errorCode = errorCode;
  }

  /**
   * Accepts a locally read raw snapshot for the current read. Normalization
   * and fingerprinting happen in local variables first; the snapshot is
   * committed atomically only when this read is still the active generation.
   * A stale (older) read's success or failure is silently ignored.
   */
  async acceptRawText(rawText: string): Promise<void> {
    const generation = this.generation;
    if (this.status !== 'reading') return;

    const normalized = normalizeLineEndings(rawText);
    let fingerprint: string;
    try {
      fingerprint = await this.fingerprintText(rawText);
    } catch {
      // Only a failure of the still-active read may mark the session failed.
      if (generation === this.generation && this.status === 'reading') {
        this.status = 'failed';
        this.errorCode = 'unknown';
      }
      return;
    }

    if (generation !== this.generation || this.status !== 'reading') return;
    this.rawText = rawText;
    this.normalizedText = normalized.normalizedText;
    this.fingerprint = fingerprint;
    this.status = 'ready';
  }

  /**
   * Replaces the ready snapshot after a verified local write or fresh review read. Does not change
   * the session id. Used so the next Accept can re-locate remaining issues
   * against the new text without calling the model again.
   */
  async commitSnapshot(rawText: string): Promise<boolean> {
    if (this.status !== 'ready') return false;
    const generation = ++this.generation;
    const normalized = normalizeLineEndings(rawText);
    let fingerprint: string;
    try {
      fingerprint = await this.fingerprintText(rawText);
    } catch {
      return false;
    }
    if (generation !== this.generation || this.status !== 'ready') return false;
    this.rawText = rawText;
    this.normalizedText = normalized.normalizedText;
    this.fingerprint = fingerprint;
    return true;
  }

  /** Marks the read as failed. No-op unless the session is currently reading. */
  markFailed(errorCode: DocumentReadErrorCode): void {
    if (this.status !== 'reading') return;
    this.status = 'failed';
    this.errorCode = errorCode;
  }
}
