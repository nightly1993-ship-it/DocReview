import { describe, expect, it } from 'vitest';

import { DocumentSession } from '../../src/document/document-session';

describe('DocumentSession', () => {
  it('starts reading and exposes a bounded preview only', async () => {
    const session = new DocumentSession();
    const initial = session.snapshot();
    expect(initial.status).toBe('reading');
    expect(initial.rawText).toBeNull();
    expect(initial.normalizedText).toBeNull();
    expect(initial.fingerprint).toBeNull();
    expect(initial.charCount).toBeNull();
    expect(initial.preview).toBeNull();
    expect(initial.errorCode).toBeNull();
  });

  it('accepts the PoC raw snapshot and normalizes line endings', async () => {
    const session = new DocumentSession();
    await session.acceptRawText('test\r');
    const snapshot = session.snapshot();
    expect(snapshot.status).toBe('ready');
    expect(snapshot.rawText).toBe('test\r');
    expect(snapshot.normalizedText).toBe('test\n');
    expect(snapshot.charCount).toBe(5);
    expect(snapshot.preview).toBe('test\n');
    expect(snapshot.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('computes a content-sensitive fingerprint that differs across text', async () => {
    const sessionA = new DocumentSession();
    const sessionB = new DocumentSession();
    await sessionA.acceptRawText('test\r');
    await sessionB.acceptRawText('test\n');
    expect(sessionA.snapshot().fingerprint).not.toBe(
      sessionB.snapshot().fingerprint,
    );
  });

  it('caps the preview to MAX_PREVIEW_CHARS', async () => {
    const session = new DocumentSession();
    await session.acceptRawText('a'.repeat(500));
    expect(session.snapshot().preview?.length).toBe(200);
    expect(session.snapshot().charCount).toBe(500);
  });

  it('commitSnapshot updates a ready session without changing its id', async () => {
    const session = new DocumentSession();
    await session.acceptRawText('hello');
    const before = session.snapshot();
    const ok = await session.commitSnapshot('helloX');
    const after = session.snapshot();
    expect(ok).toBe(true);
    expect(after.id).toBe(before.id);
    expect(after.status).toBe('ready');
    expect(after.rawText).toBe('helloX');
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });

  it('markFailed records the error and never becomes ready', () => {
    const session = new DocumentSession();
    session.markFailed('no-wps-api');
    const snapshot = session.snapshot();
    expect(snapshot.status).toBe('failed');
    expect(snapshot.errorCode).toBe('no-wps-api');
    expect(snapshot.rawText).toBeNull();
  });

  it('startReading resets a previous snapshot', async () => {
    const session = new DocumentSession();
    await session.acceptRawText('test\r');
    expect(session.snapshot().status).toBe('ready');
    session.startReading();
    const snapshot = session.snapshot();
    expect(snapshot.status).toBe('reading');
    expect(snapshot.rawText).toBeNull();
    expect(snapshot.fingerprint).toBeNull();
  });

  it('is a no-op to accept text after failure, and to fail after ready', async () => {
    const failed = new DocumentSession();
    failed.markFailed('timeout');
    await failed.acceptRawText('test\r');
    expect(failed.snapshot().status).toBe('failed');

    const ready = new DocumentSession();
    await ready.acceptRawText('test\r');
    ready.markFailed('timeout');
    expect(ready.snapshot().status).toBe('ready');
  });
});

describe('DocumentSession read-generation races', () => {
  function deferred(): {
    promise: Promise<void>;
    resolve: () => void;
    reject: (error: unknown) => void;
  } {
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it.each(['invalidate', 'reread'])('rejects a pending snapshot commit after %s', async (operation) => {
    const gate = deferred();
    const session = new DocumentSession((text) => text === 'pending'
      ? gate.promise.then(() => 'fp-pending') : Promise.resolve(`fp-${text}`));
    await session.acceptRawText('original');
    const commit = session.commitSnapshot('pending');
    if (operation === 'invalidate') session.invalidate();
    else { session.startReading(); await session.acceptRawText('new'); }
    const expected = session.snapshot();
    gate.resolve();
    expect(await commit).toBe(false);
    expect(session.snapshot()).toEqual(expected);
  });

  it('does not let an older read overwrite a newer read after retry', async () => {
    const oldGate = deferred();
    const delayedFingerprint = (text: string): Promise<string> => {
      if (text === 'old') return oldGate.promise.then(() => 'fp-old');
      return Promise.resolve('fp-new');
    };
    const session = new DocumentSession(delayedFingerprint);

    // The old read is blocked on its fingerprint gate.
    const oldCommit = session.acceptRawText('old');
    session.startReading(); // retry starts a new generation
    await session.acceptRawText('new');

    expect(session.snapshot().status).toBe('ready');
    expect(session.snapshot().rawText).toBe('new');
    expect(session.snapshot().fingerprint).toBe('fp-new');

    oldGate.resolve();
    await oldCommit;
    // The old read must not overwrite the new snapshot.
    expect(session.snapshot().status).toBe('ready');
    expect(session.snapshot().rawText).toBe('new');
    expect(session.snapshot().fingerprint).toBe('fp-new');
  });

  it('does not let an older read failure mark a newer read failed', async () => {
    const oldGate = deferred();
    const delayedFingerprint = (text: string): Promise<string> => {
      if (text === 'old') return oldGate.promise.then(() => 'fp-old');
      return Promise.resolve('fp-new');
    };
    const session = new DocumentSession(delayedFingerprint);

    const oldCommit = session.acceptRawText('old');
    session.startReading();
    await session.acceptRawText('new');

    oldGate.reject(new Error('crypto unavailable'));
    await oldCommit; // must not throw

    expect(session.snapshot().status).toBe('ready');
    expect(session.snapshot().rawText).toBe('new');
    expect(session.snapshot().fingerprint).toBe('fp-new');
  });

  it('marks the current read failed when its fingerprint rejects', async () => {
    const failing = async (): Promise<string> => {
      throw new Error('crypto unavailable');
    };
    const session = new DocumentSession(failing);
    await session.acceptRawText('test');
    expect(session.snapshot().status).toBe('failed');
    expect(session.snapshot().errorCode).toBe('unknown');
  });

  it('invalidate() makes an in-flight read a no-op and leaves failed state', async () => {
    const gate = deferred();
    const delayedFingerprint = (text: string): Promise<string> =>
      gate.promise.then(() => `fp-${text}`);
    const session = new DocumentSession(delayedFingerprint);

    const commit = session.acceptRawText('test');
    session.invalidate();
    gate.resolve();
    await commit;

    expect(session.snapshot().status).toBe('failed');
    expect(session.snapshot().rawText).toBeNull();
    expect(session.snapshot().normalizedText).toBeNull();
    expect(session.snapshot().fingerprint).toBeNull();
  });

  it('invalidate(document-changed) records the lifecycle error and clears the snapshot', () => {
    const session = new DocumentSession();
    session.invalidate('document-changed');
    const snapshot = session.snapshot();
    expect(snapshot.status).toBe('failed');
    expect(snapshot.errorCode).toBe('document-changed');
    expect(snapshot.rawText).toBeNull();
    expect(snapshot.fingerprint).toBeNull();
  });

  it('capacity-exhausted is a valid failure code', () => {
    const session = new DocumentSession();
    session.markFailed('capacity-exhausted');
    expect(session.snapshot().status).toBe('failed');
    expect(session.snapshot().errorCode).toBe('capacity-exhausted');
    expect(session.snapshot().rawText).toBeNull();
  });
});
