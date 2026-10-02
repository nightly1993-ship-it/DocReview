import { describe, expect, it } from 'vitest';

import {
  RELOAD_NOTICE_HOST_ID,
  RELOAD_NOTICE_TEXT,
  showReloadNotice,
} from '../../src/ui/reload-notice';

/** Minimal synthetic DOM: just what the notice uses. */
class FakeElement {
  id = '';
  className = '';
  type = '';
  textContent = '';
  style = { cssText: '' };
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  shadow: FakeElement | null = null;
  shadowMode: string | null = null;
  listeners = new Map<string, () => void>();
  constructor(readonly tagName: string, readonly doc: FakeDocument) {}
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  addEventListener(type: string, listener: () => void) { this.listeners.set(type, listener); }
  attachShadow(init: { mode: string }) {
    this.shadowMode = init.mode;
    this.shadow = new FakeElement('#shadow', this.doc);
    return this.shadow;
  }
  append(...nodes: FakeElement[]) {
    for (const node of nodes) { node.parent = this; this.children.push(node); }
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }
  find(predicate: (node: FakeElement) => boolean): FakeElement | null {
    if (predicate(this)) return this;
    for (const child of [...this.children, ...(this.shadow ? [this.shadow] : [])]) {
      const found = child.find(predicate);
      if (found) return found;
    }
    return null;
  }
}

class FakeDocument {
  body = new FakeElement('body', this);
  documentElement = new FakeElement('html', this);
  createElement(tag: string) { return new FakeElement(tag, this); }
  getElementById(id: string) { return this.body.find((node) => node.id === id); }
}

const asDocument = (doc: FakeDocument) => doc as unknown as Document;

describe('reload notice', () => {
  it('shows one static, closable notice in a closed shadow root', () => {
    const doc = new FakeDocument();
    expect(showReloadNotice(asDocument(doc))).toBe(true);
    const host = doc.getElementById(RELOAD_NOTICE_HOST_ID)!;
    expect(host.shadowMode).toBe('closed');
    expect(host.style.cssText).toContain('position: fixed');
    expect(host.find((node) => node.textContent === RELOAD_NOTICE_TEXT)).not.toBeNull();
    const status = host.find((node) => node.attributes.get('role') === 'status');
    expect(status).not.toBeNull();
    const buttons: FakeElement[] = [];
    host.find((node) => { if (node.tagName === 'button') buttons.push(node); return false; });
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.attributes.get('aria-label')).toBe('关闭 DocReview 提示');

    expect(showReloadNotice(asDocument(doc))).toBe(false);
    expect(doc.body.children.filter((node) => node.id === RELOAD_NOTICE_HOST_ID)).toHaveLength(1);

    buttons[0]!.listeners.get('click')!();
    expect(doc.getElementById(RELOAD_NOTICE_HOST_ID)).toBeNull();
  });

  it('asks to save before refreshing and offers no other action', () => {
    expect(RELOAD_NOTICE_TEXT).toContain('保存');
    expect(RELOAD_NOTICE_TEXT).toContain('刷新');
  });

  it('never throws when the page DOM is unusable', () => {
    const broken = { getElementById: () => { throw new Error('detached'); } } as unknown as Document;
    expect(showReloadNotice(broken)).toBe(false);
  });
});
