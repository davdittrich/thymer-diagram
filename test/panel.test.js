import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mountPanel } from '../src/panel.js';
import { svgDataUri, hash } from '../src/source.js';
import { makeRecord, makeBlock, makeUi, makeEvents } from './fake-thymer.js';

// --- Minimal DOM fake -------------------------------------------------------

function makeEl(tag) {
  const node = {
    tagName: tag,
    children: [],
    className: '',
    hidden: false,
    disabled: false,
    checked: false,
    value: '',
    textContent: '',
    src: '',
    isConnected: true,
    _listeners: {},
    appendChild(child) { node.children.push(child); return child; },
    replaceChildren(...children) { node.children = children; },
    addEventListener(type, fn) { (node._listeners[type] ??= []).push(fn); },
  };
  return node;
}

const fire = (node, type) => {
  for (const fn of node._listeners[type] ?? []) fn({ type, target: node });
};

function findByClass(root, cls) {
  if (root.className.split(' ').includes(cls)) return root;
  for (const child of root.children) {
    const hit = findByClass(child, cls);
    if (hit) return hit;
  }
  return null;
}

function findByText(root, tag, text) {
  if (root.tagName === tag && root.textContent === text) return root;
  for (const child of root.children) {
    const hit = findByText(child, tag, text);
    if (hit) return hit;
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Let mountPanel's async block loading and crypto digests settle.
const settle = async () => { for (let i = 0; i < 10; i += 1) await sleep(2); };

const svgResponse = (svg = '<svg>drawn</svg>') => ({
  status: 200,
  headers: { get: () => 'image/svg+xml' },
  text: async () => svg,
});

// --- Fixtures ---------------------------------------------------------------

const originals = {};
let dom;
let store;
let fetches;

function installStorage(mode = 'map') {
  if (mode === 'throwing') {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('blocked'); },
    });
    return;
  }
  const data = new Map();
  globalThis.localStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
  store = data;
}

beforeEach(() => {
  originals.document = globalThis.document;
  originals.localStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  originals.fetch = globalThis.fetch;
  dom = makeEl('div');
  globalThis.document = { createElement: makeEl };
  installStorage();
  fetches = [];
  globalThis.fetch = async (url) => { fetches.push(url); return svgResponse(); };
});

afterEach(() => {
  globalThis.document = originals.document;
  if (originals.localStorage) Object.defineProperty(globalThis, 'localStorage', originals.localStorage);
  else delete globalThis.localStorage;
  globalThis.fetch = originals.fetch;
});

function setup({ krokiUrl = 'https://kroki.io', record, consent } = {}) {
  if (consent) store.set(`dg-consent:${new URL(krokiUrl).origin}`, '1');
  const events = makeEvents();
  const ui = makeUi();
  const panel = {
    titles: [],
    getElement: () => dom,
    setTitle(title) { this.titles.push(title); },
  };
  const state = { activeRecord: record ?? null, krokiUrl, ui, events, consentMemory: new Set() };
  mountPanel(panel, state);
  return { panel, state, events, ui };
}

const grab = () => ({
  status: findByClass(dom, 'dg-status'),
  select: findByClass(dom, 'dg-select'),
  textarea: findByClass(dom, 'dg-editor'),
  consentBanner: findByClass(dom, 'dg-consent'),
  error: findByClass(dom, 'dg-error') ?? findByClass(dom, 'dg-warn'),
  previewBox: findByClass(dom, 'dg-preview-box'),
  allow: findByText(dom, 'button', 'Allow'),
  decline: findByText(dom, 'button', 'Decline'),
  previewBtn: findByText(dom, 'button', 'Preview'),
  saveBtn: findByText(dom, 'button', 'Save'),
});

// --- Tests ------------------------------------------------------------------

test('mounts with a title and lists diagram blocks, auto-selecting the first', async () => {
  const record = makeRecord();
  const b1 = makeBlock(record, ['mermaid', 'graph TD']);
  makeBlock(record, ['dot', 'digraph{a->b}'], { guid: 'b2' });
  const { panel } = setup({ record });
  await settle();

  const { select, textarea, status } = grab();
  assert.deepEqual(panel.titles, ['Diagrams as Code']);
  assert.equal(status.textContent, 'https://kroki.io');
  assert.deepEqual(select.children.map((o) => o.textContent), ['#1 mermaid', '#2 dot']);
  assert.equal(select.value, '0');
  assert.ok(b1.guid);
  assert.equal(textarea.value, 'mermaid\ngraph TD');

  // Switching blocks loads that block's source.
  select.value = '1';
  fire(select, 'change');
  await settle();
  assert.equal(textarea.value, 'dot\ndigraph{a->b}');
});

test('disables all controls when no page is open', async () => {
  setup({ record: null });
  await settle();
  const { status, select, textarea, previewBtn, saveBtn } = grab();
  assert.equal(status.textContent, 'Open a page to edit diagrams.');
  for (const control of [select, textarea, previewBtn, saveBtn]) {
    assert.equal(control.disabled, true);
  }
});

test('shows the segment error inline and disables Preview/Save for a bad block', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'graph TD']);
  record.items.push({ type: 'text', guid: 'bad', parent_guid: block.guid, segments: [{ type: 'mention', text: 'u' }] });
  setup({ record, consent: true });
  await settle();

  const { textarea, error, previewBtn, saveBtn } = grab();
  assert.equal(textarea.value, '');
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /unsupported mention/);
  assert.equal(previewBtn.disabled, true);
  assert.equal(saveBtn.disabled, true);
});

test('shows an error banner for an invalid Kroki URL', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ krokiUrl: 'http://kroki.io', record });
  await settle();
  const { status, error } = grab();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /https/);
  assert.notEqual(status.textContent, 'http://kroki.io');
});

test('asks consent for non-loopback servers and stores an acceptance', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record }); // no stored consent
  await settle();

  const { consentBanner, allow, previewBtn } = grab();
  assert.equal(consentBanner.hidden, false);
  fire(previewBtn, 'click');
  await settle();
  assert.equal(fetches.length, 0, 'no Kroki request before consent');

  fire(allow, 'click');
  await settle();
  assert.equal(store.get('dg-consent:https://kroki.io'), '1');
  assert.equal(consentBanner.hidden, true);
  assert.equal(fetches.length, 1, 'Allow renders the current block');
});

test('declined consent is not stored and keeps requests gated', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record });
  await settle();

  const { consentBanner, decline, previewBtn } = grab();
  fire(decline, 'click');
  assert.equal(consentBanner.hidden, true);
  assert.equal(store.has('dg-consent:https://kroki.io'), false);

  fire(previewBtn, 'click');
  await settle();
  assert.equal(fetches.length, 0);
});

test('loopback servers skip the consent banner', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ krokiUrl: 'http://localhost:8000', record });
  await settle();

  assert.equal(grab().consentBanner.hidden, true);
  assert.equal(fetches.length, 1, 'auto-preview ran without a banner');
});

test('auto-preview debounces typing by 800 ms and renders once', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  setup({ record, consent: true });
  await settle();
  assert.equal(fetches.length, 1, 'initial block render');

  const { textarea } = grab();
  textarea.value = 'mermaid\ngraph LR';
  fire(textarea, 'input');
  await sleep(700);
  assert.equal(fetches.length, 1, 'no request while typing settles');
  await sleep(300);
  assert.equal(fetches.length, 2, 'one request after the debounce window');
});

test('preview shows an img data URI and Save reuses the cached SVG', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'graph TD']);
  setup({ record, consent: true });
  await settle();
  assert.equal(fetches.length, 1);

  const { previewBtn, saveBtn, previewBox } = grab();
  fire(previewBtn, 'click');
  await settle();
  assert.equal(fetches.length, 1, 'identical source hits the cache');
  const img = previewBox.children[0];
  assert.equal(img.className, 'dg-preview');
  assert.equal(img.src, svgDataUri('<svg>drawn</svg>'));

  fire(saveBtn, 'click');
  await settle();
  assert.equal(fetches.length, 1, 'Save reuses the preview cache');
  const art = record.items.find((i) => i.type === 'artifact');
  assert.ok(art);
  assert.equal(art.artifact.title, 'mermaid');
  assert.equal(art.props['dg-src'], block.guid);
  assert.equal(art.props['dg-hash'], await hash('mermaid\ngraph TD'));
});

test('clearing the editor clears the preview without calling Kroki', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  setup({ record, consent: true });
  await settle();

  const { textarea, previewBtn, previewBox } = grab();
  textarea.value = '';
  fire(previewBtn, 'click');
  await settle();
  assert.equal(previewBox.children.length, 0);
  assert.equal(fetches.length, 1, 'no new request for unparsable text');
});

test('Save without consent writes the block but skips the artifact', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'graph TD']);
  setup({ record }); // no consent
  await settle();

  const { saveBtn } = grab();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(fetches.length, 0, 'no Kroki request without consent');
  assert.ok(record.calls.setSegments.some((c) => c.segs[0]?.text === 'graph TD'));
  assert.equal(record.items.find((i) => i.type === 'artifact'), undefined);
  assert.ok(block.guid);
});

test('Save refuses payloads over the 2 MiB cap and keeps the buffer', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  globalThis.fetch = async () => svgResponse('<svg>' + 'a'.repeat(2_097_152) + '</svg>');
  setup({ record, consent: true });
  await settle();

  const { saveBtn, textarea, error } = grab();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /2 MiB/);
  assert.equal(textarea.value, 'mermaid\nx', 'typed buffer kept');
  assert.equal(record.items.find((i) => i.type === 'artifact'), undefined);
});

test('Save reports a render failure and keeps the old picture', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'graph TD']);
  setup({ record, consent: true });
  await settle();
  globalThis.fetch = async () => ({ status: 500, text: async () => 'boom' });

  const { saveBtn, textarea, error } = grab();
  textarea.value = 'mermaid\nchanged'; // cache miss forces a Save-time render
  fire(saveBtn, 'click');
  await settle();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /500/);
  assert.equal(textarea.value, 'mermaid\nchanged', 'typed buffer kept');
  assert.equal(record.items.find((i) => i.type === 'artifact'), undefined);
  assert.ok(block.guid);
});

test('closing the panel aborts an in-flight preview and unsubscribes', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  let sawAbort = false;
  let call = 0;
  globalThis.fetch = async (url, options) => {
    call += 1;
    if (call === 1) return svgResponse(); // the initial auto-render resolves
    return new Promise((resolve) => {
      options.signal.addEventListener('abort', () => { sawAbort = true; resolve(svgResponse()); });
    });
  };
  const { events, panel } = setup({ record, consent: true });
  await settle();

  const { textarea } = grab();
  textarea.value = 'mermaid\nchanged';
  fire(textarea, 'input');
  await sleep(850); // debounce fired, request in flight
  assert.equal(sawAbort, false);

  events.emit('panel.closed', { panel });
  assert.equal(sawAbort, true, 'in-flight request aborted on close');
  assert.equal(events.offs.length, 2, 'both handlers unsubscribed');
});