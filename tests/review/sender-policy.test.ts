import { describe, expect, it } from 'vitest';

import handlerSource from '../../src/review/background-handler.ts?raw';

import {
  OA_PAGE_ORIGIN,
  POLICY_MESSAGE_TYPES,
  isMessageAllowed,
  oaPageTarget,
  senderContext,
  type PolicySender,
} from '../../src/review/sender-policy';

const ID = 'eggpallcomdofimbkpkcfghieabkeold';
const popup: PolicySender = { id: ID, url: `chrome-extension://${ID}/popup.html`, origin: `chrome-extension://${ID}` };
const options: PolicySender = {
  id: ID, url: `chrome-extension://${ID}/options.html`, origin: `chrome-extension://${ID}`,
  tab: { id: 9 }, frameId: 0, documentId: 'opt-doc',
};
const oaPage: PolicySender = {
  id: ID, url: `${OA_PAGE_ORIGIN}/spa/workflow/index.html`, origin: OA_PAGE_ORIGIN,
  tab: { id: 7 }, frameId: 0, documentId: 'doc-1',
};

const SETTINGS = ['docreview-oauth', 'docreview-device-auth', 'docreview-list-models'];
const PAGE = [
  'docreview-has-key', 'docreview-review', 'docreview-chat', 'docreview-cancel-model',
  'docreview-model-heartbeat', 'docreview-write', 'docreview-reveal', 'docreview-wps-target', 'docreview-layout-read',
  'docreview-layout-live-read', 'docreview-layout-apply', 'docreview-numbering-read', 'docreview-numbering-convert',
];

describe('sender policy', () => {
  it('classifies popup and options (even in a tab) as settings pages', () => {
    expect(senderContext(popup, ID)).toBe('settings-page');
    expect(senderContext(options, ID)).toBe('settings-page');
  });

  it('classifies only the approved OA top frame with a documentId as the page', () => {
    expect(senderContext(oaPage, ID)).toBe('oa-page');
    expect(oaPageTarget(oaPage, ID)).toEqual({ tabId: 7, documentId: 'doc-1' });
    for (const bad of [
      { ...oaPage, frameId: 3 },
      { ...oaPage, origin: 'http://192.168.1.7:8089' },
      { ...oaPage, origin: 'http://evil.test' },
      { ...oaPage, documentId: undefined },
      { ...oaPage, documentId: '' },
      { ...oaPage, tab: undefined },
      { ...oaPage, id: 'other-extension' },
    ]) {
      expect(senderContext(bad, ID)).toBeNull();
      expect(oaPageTarget(bad, ID)).toBeNull();
    }
  });

  it('rejects other extension pages, other extensions and missing senders', () => {
    expect(senderContext({ ...popup, url: `chrome-extension://${ID}/sandbox.html` }, ID)).toBeNull();
    expect(senderContext({ ...popup, url: 'chrome-extension://otherid/popup.html' }, ID)).toBeNull();
    expect(senderContext({ ...popup, id: 'otherid' }, ID)).toBeNull();
    expect(senderContext({ ...popup, url: 'not a url' }, ID)).toBeNull();
    expect(senderContext(undefined, ID)).toBeNull();
    expect(senderContext({}, ID)).toBeNull();
  });

  it('allows settings messages only from settings pages', () => {
    for (const type of SETTINGS) {
      expect(isMessageAllowed({ type }, popup, ID)).toBe(true);
      expect(isMessageAllowed({ type }, options, ID)).toBe(true);
      expect(isMessageAllowed({ type }, oaPage, ID)).toBe(false);
    }
  });

  it('allows page messages only from the OA page', () => {
    for (const type of PAGE) {
      expect(isMessageAllowed({ type }, oaPage, ID)).toBe(true);
      expect(isMessageAllowed({ type }, popup, ID)).toBe(false);
      expect(isMessageAllowed({ type }, options, ID)).toBe(false);
    }
  });

  it('has a rule for exactly the listed types and for every type the background parses', () => {
    // Audit A-05: numbering read/convert (a write) were missing from this test.
    expect([...POLICY_MESSAGE_TYPES].sort()).toEqual([...SETTINGS, ...PAGE].sort());
    const parsed = new Set([...handlerSource.matchAll(/record\.type === '(docreview-[a-z-]+)'/gu)].map(m => m[1]!));
    expect(parsed.size).toBeGreaterThan(10);
    for (const type of parsed) expect(POLICY_MESSAGE_TYPES).toContain(type);
  });

  it('rejects unknown, inherited and malformed message types', () => {
    expect(isMessageAllowed({ type: 'docreview-unknown' }, oaPage, ID)).toBe(false);
    expect(isMessageAllowed({ type: 'toString' }, oaPage, ID)).toBe(false);
    expect(isMessageAllowed({ type: '__proto__' }, oaPage, ID)).toBe(false);
    expect(isMessageAllowed({}, oaPage, ID)).toBe(false);
    expect(isMessageAllowed(null, oaPage, ID)).toBe(false);
    expect(isMessageAllowed('docreview-review', oaPage, ID)).toBe(false);
  });
});
