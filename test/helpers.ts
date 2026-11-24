import type { RawControl, RawPage } from '../src/model.ts';

export function rawControl(over: Partial<RawControl> = {}): RawControl {
  const role = over.role ?? 'button';
  const name = over.name ?? 'Open';
  return {
    key: `${role}|${name}|0`, role, name, nth: 0, tag: role === 'link' ? 'a' : 'button', type: null, href: null,
    target: null, download: false, testId: null, css: 'body > button', inForm: false, isSubmit: false,
    disabled: false, required: false, expanded: null, selected: false, options: null, inDialog: false, ignored: false,
    box: { x: 0, y: 0, width: 10, height: 10 }, visibility: 'visible',
    ...over,
  };
}

export function rawPage(over: Partial<RawPage> = {}): RawPage {
  return {
    url: 'https://app.test/', title: 'T', headings: [], dialogs: [], selectedTabs: [], textLength: 0, wordCount: 0, sectionCount: 0,
    pageHeight: 800, controls: [], ...over,
  };
}
