import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { mountPanel } from '../src/panel.js';
import { svgDataUri, hash } from '../src/source.js';
import { makeRecord, makeItem, makeBlock, makeUi, makeEvents } from './fake-thymer.js';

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
    prepend(child) { node.children.unshift(child); },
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
  promptBar: findByClass(dom, 'dg-prompt'),
  error: findByClass(dom, 'dg-error') ?? findByClass(dom, 'dg-warn'),
  previewBox: findByClass(dom, 'dg-preview-box'),
  allow: findByText(dom, 'button', 'Allow'),
  decline: findByText(dom, 'button', 'Decline'),
  newBtn: findByText(dom, 'button', 'New diagram'),
  switchBtn: findByText(dom, 'button', 'Switch to current page'),
  previewBtn: findByText(dom, 'button', 'Preview'),
  saveBtn: findByText(dom, 'button', 'Save'),
});

const promptButton = (label) => findByText(findByClass(dom, 'dg-prompt'), 'button', label);

// --- Tests ------------------------------------------------------------------

// The fake DOM has no CSS: a class rule that sets display beats [hidden] in a browser.
test('every hideable element with a display rule also hides on [hidden]', () => {
  const src = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
  const js = src('panel.js');
  const css = src('panel.css');
  const hideable = [...js.matchAll(/const (\w+) = el\('\w+', '([\w-]+)'\)/g)]
    .filter(([, name]) => js.includes(`${name}.hidden`))
    .map(([, , cls]) => cls);
  assert.ok(hideable.includes('dg-consent'));
  for (const cls of hideable) {
    if (new RegExp(`\\.${cls} \\{[^}]*display:`).test(css)) assert.match(css, new RegExp(`\\.${cls}\\[hidden\\]`));
  }
});

test('mounts with a title and lists diagram blocks, auto-selecting the first', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  makeBlock(record, ['dot', 'digraph{a->b}'], { guid: 'b2' });
  const { panel } = setup({ record });
  await settle();

  const { select, textarea, status } = grab();
  assert.deepEqual(panel.titles, ['Diagrams as Code']);
  assert.equal(status.textContent, 'https://kroki.io');
  assert.deepEqual(select.children.map((o) => o.textContent), ['#1 mermaid', '#2 dot']);
  assert.equal(select.value, '0');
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
  makeBlock(record, ['mermaid', 'graph TD']);
  setup({ record }); // no consent
  await settle();

  const { saveBtn } = grab();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(fetches.length, 0, 'no Kroki request without consent');
  assert.ok(record.calls.setSegments.some((c) => c.segs[0]?.text === 'graph TD'));
  assert.equal(record.items.find((i) => i.type === 'artifact'), undefined);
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
  assert.match(error.textContent, /^Picture is over the 2 MiB limit \(\d+ bytes\); the picture was not saved\.$/);
  assert.equal(textarea.value, 'mermaid\nx', 'typed buffer kept');
  assert.equal(record.items.find((i) => i.type === 'artifact'), undefined);
});

test('Save reports a render failure and keeps the old picture', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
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
});

test('a page with no diagrams loads the starter source for a new diagram', async () => {
  const record = makeRecord();
  setup({ record, consent: true });
  await settle();

  const { textarea, saveBtn, select } = grab();
  assert.equal(textarea.value, 'mermaid\ngraph LR\n  A --> B');
  assert.equal(saveBtn.disabled, false);
  assert.equal(select.disabled, true);
});

test('Save on a new diagram creates one block, binds it, and never duplicates on retry', async () => {
  const record = makeRecord();
  setup({ record, consent: true });
  await settle();

  const { saveBtn, textarea } = grab();
  fire(saveBtn, 'click');
  await settle();

  const blocks = record.items.filter((i) => i.type === 'block');
  assert.equal(blocks.length, 1, 'exactly one block created');
  const art = record.items.find((i) => i.type === 'artifact');
  assert.ok(art, 'artifact saved for the new block');
  assert.equal(art.props['dg-src'], blocks[0].guid);

  fire(saveBtn, 'click'); // retry must update, not create another block
  await settle();
  assert.equal(record.items.filter((i) => i.type === 'block').length, 1);
  assert.equal(textarea.value, 'mermaid\ngraph LR\n  A --> B');
});

test('switching blocks with unsaved edits asks Discard or Stay', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'first']);
  makeBlock(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();

  const { select, textarea, promptBar } = grab();
  textarea.value = 'mermaid\nunsaved';
  fire(textarea, 'input');
  select.value = '1';
  fire(select, 'change');
  assert.equal(promptBar.hidden, false);
  assert.match(findByText(promptBar, 'span', 'You have unsaved edits.')?.textContent ?? '', /unsaved/);

  fire(promptButton('Stay'), 'click');
  assert.equal(textarea.value, 'mermaid\nunsaved', 'Stay keeps the buffer');
  assert.equal(select.value, '0', 'the view snaps back to the loaded block');

  select.value = '1';
  fire(select, 'change');
  fire(promptButton('Discard'), 'click');
  await settle();
  assert.equal(textarea.value, 'dot\nsecond');
});

test('Switch to current page reloads from another panel and stays gated on edits', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'page one']);
  const other = makeRecord();
  other.guid = 'rec2';
  makeBlock(other, ['d2', 'page two']);
  const { ui, panel } = setup({ record, consent: true });
  ui.getPanels = () => [panel, { getActiveRecord: () => null }, { getActiveRecord: () => other }];
  await settle();

  const { switchBtn, textarea } = grab();
  assert.equal(switchBtn.disabled, false);
  fire(switchBtn, 'click');
  await settle();
  assert.equal(textarea.value, 'd2\npage two', 'list reloaded from the other panel’s record');

  // Disabled while edits are unsaved or no other panel has a record.
  textarea.value = 'd2\ndirty';
  fire(textarea, 'input');
  assert.equal(switchBtn.disabled, true);
  ui.getPanels = () => [panel];
  textarea.value = 'd2\npage two';
  fire(textarea, 'input');
  await settle();
  assert.equal(switchBtn.disabled, true);
});

function externalEdit(record) {
  const liveLine = record.items.find((i) => i.guid === 'blk1-l1');
  liveLine.segments = [{ type: 'text', text: 'edited elsewhere' }]; // external edit
}

test('a bad block keeps New diagram available as the recovery path', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'graph TD']);
  record.items.push({ type: 'text', guid: 'bad', parent_guid: block.guid, segments: [{ type: 'mention', text: 'u' }] });
  setup({ record, consent: true });
  await settle();

  const { newBtn, previewBtn, saveBtn } = grab();
  assert.equal(previewBtn.disabled, true);
  assert.equal(saveBtn.disabled, true);
  assert.equal(newBtn.disabled, false, 'New diagram must stay clickable to escape a bad block');
});

test('a second Save without external edits does not raise a conflict', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  setup({ record, consent: true });
  await settle();

  const { saveBtn, textarea, promptBar } = grab();
  textarea.value = 'mermaid\nedited here';
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, true, 'first save writes cleanly');

  fire(saveBtn, 'click'); // no external edit in between
  await settle();
  assert.equal(promptBar.hidden, true, 'repeat save must not see its own write as an external change');
  assert.equal(record.items.filter((i) => i.type === 'artifact').length, 1);
});

test('Save aborts on a conflict and Reload loads the live text', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'original']);
  setup({ record, consent: true });
  await settle();
  externalEdit(record);

  const { saveBtn, textarea, promptBar } = grab();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false);
  assert.match(findByText(promptBar, 'span', 'The block changed outside the panel.')?.textContent ?? '', /changed outside/);
  assert.equal(record.calls.setSegments.length, 0, 'Save aborted before writing');

  fire(promptButton('Reload'), 'click');
  await settle();
  assert.equal(textarea.value, 'mermaid\nedited elsewhere', 'Reload loads the live text');
});

test('Overwrite pushes the buffer through despite a conflict', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'original']);
  setup({ record, consent: true });
  await settle();
  externalEdit(record);

  const { saveBtn } = grab();
  fire(saveBtn, 'click');
  await settle();
  fire(promptButton('Overwrite'), 'click');
  await settle();
  assert.ok(record.calls.setSegments.some((c) => c.segs[0]?.text === 'original'),
    'the panel buffer wins the overwrite');
});

test('Save on a block deleted from the page offers Create new or Cancel', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'temp']);
  setup({ record, consent: true });
  await settle();

  const items = record.items.findIndex((i) => i.guid === block.guid);
  record.items.splice(items, 3); // drop the block and its two lines

  const { saveBtn, promptBar } = grab();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false);
  assert.match(findByText(promptBar, 'span', 'The diagram block was deleted on the page.')?.textContent ?? '', /deleted/);

  fire(promptButton('Cancel'), 'click');
  assert.equal(record.items.filter((i) => i.type === 'block').length, 0);

  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false, 'the second Save asks again');
  fire(promptButton('Create new'), 'click');
  await settle();
  assert.equal(record.items.filter((i) => i.type === 'block').length, 1, 'Create new writes a fresh block');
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
function findByTag(root, tag) {
  if (root.tagName === tag) return root;
  for (const child of root.children) {
    const hit = findByTag(child, tag);
    if (hit) return hit;
  }
  return null;
}

const autoBox = () => findByTag(dom, 'input');
// The block's source lines as they are on the page.
const pageLines = (record) => record.items.filter((i) => i.type === 'text').map((i) => i.segments[0].text);
const artifacts = (record) => record.items.filter((i) => i.type === 'artifact');

test('Auto-preview is a checkbox inside its label and stays usable on a page with no diagrams', async () => {
  setup({ record: makeRecord(), consent: true });
  await settle();
  assert.equal(autoBox().type, 'checkbox');
  assert.ok(findByTag(dom, 'label').children.includes(autoBox()));
  assert.equal(autoBox().disabled, false);
});

test('Save writes to the page the panel was mounted for', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'mine']);
  const other = makeRecord();
  const { state } = setup({ record, consent: true });
  await settle();
  state.activeRecord = other; // the Edit command ran on another page

  const { textarea, saveBtn } = grab();
  textarea.value = 'mermaid\nedited';
  fire(saveBtn, 'click');
  await settle();
  assert.deepEqual(pageLines(record), ['mermaid', 'edited']);
  assert.equal(artifacts(record).length, 1);
  assert.equal(other.items.length, 0);
});

test('a later config change does not redirect diagram text past consent', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const { state } = setup({ krokiUrl: 'http://localhost:8000', record });
  await settle();
  state.krokiUrl = 'https://elsewhere.example';

  const { textarea, previewBtn, saveBtn } = grab();
  textarea.value = 'mermaid\npreviewed';
  fire(previewBtn, 'click');
  await settle();
  textarea.value = 'mermaid\nsaved';
  fire(saveBtn, 'click');
  await settle();
  assert.deepEqual(fetches, Array(3).fill('http://localhost:8000/mermaid/svg'));
});

test('a double click on Save creates one block', async () => {
  const record = makeRecord();
  // The app writes slowly: the second click lands before the first block exists.
  const createLineItem = record.createLineItem;
  record.createLineItem = async (...args) => { await sleep(5); return createLineItem(...args); };
  setup({ record, consent: true });
  await settle();

  const { saveBtn } = grab();
  fire(saveBtn, 'click');
  fire(saveBtn, 'click');
  await settle();
  await settle();
  assert.equal(record.items.filter((i) => i.type === 'block').length, 1);
  assert.equal(artifacts(record).length, 1);
});

test('Save, New, select and Switch are disabled while a Save runs', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const other = makeRecord();
  const { ui, panel } = setup({ record, consent: true });
  ui.getPanels = () => [panel, { getActiveRecord: () => other }];
  await settle();
  autoBox().checked = false;

  const { saveBtn, newBtn, select, switchBtn, textarea } = grab();
  const locks = () => [saveBtn, newBtn, select, switchBtn].map((c) => c.disabled);
  fire(saveBtn, 'click');
  assert.deepEqual(locks(), [true, true, true, true]);
  fire(textarea, 'input'); // typing must not unlock Switch
  assert.equal(switchBtn.disabled, true);
  await settle();
  assert.deepEqual(locks(), [false, false, false, false]);
});

for (const [kind, lines] of [['an existing', ['mermaid', 'graph TD']], ['a new', null]]) {
  test(`Save of ${kind} block writes one snapshot of the text while typing goes on`, async () => {
    const record = makeRecord();
    if (lines) makeBlock(record, lines);
    setup({ record, consent: true });
    await settle();
    autoBox().checked = false;

    const { textarea, saveBtn } = grab();
    textarea.value = 'mermaid\nsaved';
    fire(saveBtn, 'click');
    textarea.value = 'mermaid\ntyped later';
    fire(textarea, 'input');
    await settle();
    assert.deepEqual(pageLines(record), ['mermaid', 'saved']);
    assert.equal(artifacts(record)[0].props['dg-hash'], await hash('mermaid\nsaved'));
  });
}

test('typing during Save does not cancel the picture save', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  autoBox().checked = false;
  let release;
  globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => {
    release = () => resolve(svgResponse());
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });

  const { textarea, saveBtn } = grab();
  textarea.value = 'mermaid\nchanged';
  fire(saveBtn, 'click');
  await settle();
  fire(textarea, 'input');
  release();
  await settle();
  assert.equal(artifacts(record).length, 1);
});

test('Save without consent leaves the panel clean', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'first']);
  makeBlock(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record });
  await settle();

  const { textarea, saveBtn, select, promptBar } = grab();
  textarea.value = 'mermaid\nedited';
  fire(saveBtn, 'click');
  await settle();
  select.value = '1';
  fire(select, 'change');
  await settle();
  assert.equal(promptBar.hidden, true);
  assert.equal(textarea.value, 'dot\nsecond');
});

test('a successful write without consent re-arms the conflict check', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record });
  await settle();

  const { saveBtn, promptBar } = grab();
  record.failSetSegments = true;
  fire(saveBtn, 'click');
  await settle();
  record.failSetSegments = false;
  fire(saveBtn, 'click');
  await settle();
  externalEdit(record);
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false);
});

test('New diagram deselects the old entry and updates Switch', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const other = makeRecord();
  const { ui, panel } = setup({ record, consent: true });
  ui.getPanels = () => [panel, { getActiveRecord: () => other }];
  await settle();
  autoBox().checked = false;

  const { select, newBtn, switchBtn, textarea } = grab();
  textarea.value = 'mermaid\nunsaved';
  fire(textarea, 'input');
  fire(newBtn, 'click');
  fire(promptButton('Discard'), 'click');
  assert.equal(select.value, '');
  assert.equal(switchBtn.disabled, false);

  textarea.value = 'mermaid\nnew edits';
  select.value = '0';
  fire(select, 'change');
  fire(promptButton('Stay'), 'click');
  assert.notEqual(select.value, '0', 'Stay keeps the entry selectable');
});

test('Save of a new diagram keeps the preview cache and selects the new entry', async () => {
  const record = makeRecord();
  setup({ record, consent: true });
  await settle();

  const { previewBtn, saveBtn, select, previewBox } = grab();
  fire(previewBtn, 'click');
  await settle();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(fetches.length, 1);
  assert.equal(previewBox.children.length, 1);
  assert.equal(select.children.length, 1);
  assert.equal(select.value, '0');
  assert.equal(select.disabled, false);
  assert.equal(artifacts(record).length, 1);
});

test('Preview and a declined Save ask for consent again', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record });
  await settle();

  const { consentBanner, decline, previewBtn, saveBtn } = grab();
  fire(decline, 'click');
  fire(previewBtn, 'click');
  assert.equal(consentBanner.hidden, false, 'Preview asks again');
  fire(decline, 'click');
  fire(saveBtn, 'click');
  await settle();
  assert.equal(consentBanner.hidden, false, 'Save asks again');
  assert.equal(fetches.length, 0);
});

test('an invalid Kroki URL never brings the consent banner back', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ krokiUrl: 'http://kroki.io', record });
  await settle();

  const { consentBanner, decline, previewBtn } = grab();
  fire(decline, 'click');
  fire(previewBtn, 'click');
  assert.equal(consentBanner.hidden, true);
});

test('a conflict prompt closes on Save, block switch and New diagram', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  makeBlock(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();
  const { saveBtn, select, newBtn, promptBar } = grab();
  const line = record.items.find((i) => i.guid === 'blk1-l1');
  const conflict = async (text) => {
    line.segments = [{ type: 'text', text }];
    fire(saveBtn, 'click');
    await settle();
    assert.equal(promptBar.hidden, false);
  };

  await conflict('one');
  line.segments = [{ type: 'text', text: 'x' }];
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, true, 'Save');

  await conflict('two');
  select.value = '1';
  fire(select, 'change');
  assert.equal(promptBar.hidden, true, 'block switch');

  await settle();
  select.value = '0';
  fire(select, 'change');
  await settle();
  await conflict('three');
  fire(newBtn, 'click');
  assert.equal(promptBar.hidden, true, 'New diagram');
});

test('the over-512-KiB warning stays after the picture is saved', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  globalThis.fetch = async () => svgResponse('<svg>' + 'a'.repeat(600_000) + '</svg>');
  setup({ record, consent: true });
  await settle();
  fire(grab().saveBtn, 'click');
  await settle();
  const { error } = grab();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /512 KiB/);
});

test('Save, New and select stay disabled while Switch loads the other page', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'page one']);
  const other = makeRecord();
  other.guid = 'rec2';
  makeBlock(other, ['d2', 'page two']);
  const { ui, panel } = setup({ record, consent: true });
  ui.getPanels = () => [panel, { getActiveRecord: () => other }];
  await settle();
  const { switchBtn, saveBtn, newBtn, select } = grab();
  fire(switchBtn, 'click');
  assert.deepEqual([saveBtn.disabled, newBtn.disabled, select.disabled], [true, true, true]);
  await settle();
  assert.deepEqual([saveBtn.disabled, newBtn.disabled, select.disabled], [false, false, false]);
});

test('an invalid Kroki URL shows no consent banner at mount', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ krokiUrl: 'http://kroki.io', record });
  await settle();
  assert.equal(grab().consentBanner.hidden, true);
});

test('a second Save of source with a whitespace-only line raises no conflict', async () => {
  const record = makeRecord();
  setup({ record, consent: true });
  await settle();
  const { textarea, saveBtn, promptBar } = grab();
  textarea.value = 'mermaid\ngraph LR\n  \n  A --> B';
  fire(textarea, 'input');
  fire(saveBtn, 'click');
  await settle();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, true);
});

test('a slow Save does not overwrite the picture of newer block text', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  let release;
  const pending = [];
  globalThis.fetch = async () => {
    await new Promise((r) => { release = r; pending.push(r); });
    return svgResponse('<svg>old</svg>');
  };
  setup({ record, consent: true });
  await settle();
  // Mount's auto-preview stays pending; release now belongs to Save's own render.
  fire(grab().saveBtn, 'click');
  await settle();
  record.items.find((i) => i.guid === 'blk1-l1').segments = [{ type: 'text', text: 'newer' }];
  release();
  await settle();
  assert.equal(record.items.filter((i) => i.type === 'artifact').length, 0);
  for (const r of pending) r(); // the mount preview ends too, so its 30 s timer clears
});

test('a preview that succeeds later keeps the Save error', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  const { textarea, saveBtn, previewBtn } = grab();
  globalThis.fetch = async () => ({ status: 429, headers: { get: () => '' }, text: async () => 'slow down' });
  textarea.value = 'mermaid\ny';
  fire(saveBtn, 'click');
  await settle();
  globalThis.fetch = async () => svgResponse();
  fire(previewBtn, 'click');
  await settle();
  const { error } = grab();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /429/);
});

test('Switch is enabled again after picking an unsupported block', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  makeBlock(record, ['dot', 'second'], { guid: 'b2' });
  record.items.find((i) => i.guid === 'b2-l1').segments = [{ type: 'mention', text: 'm' }];
  const other = makeRecord();
  other.guid = 'rec2';
  const { ui, panel } = setup({ record, consent: true });
  ui.getPanels = () => [panel, { getActiveRecord: () => other }];
  await settle();
  const { textarea, select, switchBtn } = grab();
  textarea.value = 'mermaid\ndirty';
  fire(textarea, 'input');
  select.value = '1';
  fire(select, 'change');
  fire(promptButton('Discard'), 'click');
  await settle();
  assert.equal(switchBtn.disabled, false);
});

test('an edit while Preview hashes sends no request for the old text', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  autoBox().checked = false;

  const { textarea, previewBtn } = grab();
  textarea.value = 'mermaid\nold';
  fire(previewBtn, 'click');
  textarea.value = 'mermaid\nnewer';
  fire(textarea, 'input');
  await settle();
  assert.equal(fetches.length, 1);
});

test('a panel gone while the block loads sends no diagram text', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const { events, panel } = setup({ record, consent: true });
  dom.isConnected = false;
  events.emit('panel.closed', { panel });
  await settle();
  assert.equal(fetches.length, 0);
});

test('a retry after a failed write still asks about an external edit', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();

  const { saveBtn, textarea, promptBar } = grab();
  textarea.value = 'mermaid\nmine';
  record.failSetSegments = true;
  fire(saveBtn, 'click');
  await settle();
  record.failSetSegments = false;
  externalEdit(record);
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false);
  assert.equal(pageLines(record)[1], 'edited elsewhere');
});

test('Overwrite of unparsable text leaves no bypass for the next Save', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  externalEdit(record);

  const { saveBtn, textarea, promptBar } = grab();
  textarea.value = 'mermaid\nmine';
  fire(saveBtn, 'click');
  await settle();
  textarea.value = '';
  fire(promptButton('Overwrite'), 'click');
  await settle();
  textarea.value = 'mermaid\nmine';
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false);
  assert.equal(pageLines(record)[1], 'edited elsewhere');
});

const controlLocks = () => {
  const { textarea, newBtn, previewBtn, saveBtn, select, switchBtn } = grab();
  return [textarea, newBtn, previewBtn, saveBtn, select, switchBtn].map((c) => c.disabled);
};

test('controls stay locked while the first load runs, but not while it renders', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  // The first render ends only when the panel closes, so its 30 s timer cannot outlive the test.
  globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  const { ui, panel, events } = setup({ record, consent: true });
  ui.getPanels = () => [panel, { getActiveRecord: () => makeRecord() }];
  assert.deepEqual(controlLocks(), Array(6).fill(true));
  await settle();
  assert.deepEqual(controlLocks(), Array(6).fill(false));
  events.emit('panel.closed', { panel });
});

test('Switch locks the controls and drops a prompt about the old page', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const other = makeRecord();
  other.guid = 'rec2';
  const { ui, panel } = setup({ record, consent: true });
  ui.getPanels = () => [panel, { getActiveRecord: () => other }];
  await settle();
  externalEdit(record);
  const { saveBtn, switchBtn, promptBar } = grab();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false);

  fire(switchBtn, 'click');
  assert.equal(promptBar.hidden, true);
  assert.deepEqual(controlLocks(), Array(6).fill(true));
});

test('turning Auto-preview on renders a new diagram', async () => {
  setup({ record: makeRecord(), consent: true });
  await settle();
  autoBox().checked = false;
  fire(autoBox(), 'change');
  autoBox().checked = true;
  fire(autoBox(), 'change');
  await settle();
  assert.equal(fetches.length, 1);
});

test('a Save that changes the type relabels the selected entry', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  makeBlock(record, ['mermaid', 'y'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();

  const { select, textarea, saveBtn } = grab();
  select.value = '1';
  fire(select, 'change');
  await settle();
  textarea.value = 'DOT \ndigraph{a->b}';
  fire(saveBtn, 'click');
  await settle();
  assert.deepEqual(select.children.map((o) => o.textContent), ['#1 mermaid', '#2 dot']);
});

test('a cached preview clears an earlier preview error', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  const { textarea, previewBtn } = grab();
  globalThis.fetch = async () => ({ status: 400, headers: { get: () => '' }, text: async () => 'bad' });
  textarea.value = 'mermaid\nbroken';
  fire(previewBtn, 'click');
  await settle();
  textarea.value = 'mermaid\nx';
  fire(previewBtn, 'click');
  await settle();
  assert.equal(grab().error.hidden, true);
});

test('reselecting a block shows the lines it has now', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  makeBlock(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();
  const { select, textarea } = grab();
  record.items.push(makeItem('late', 'text', { segments: [{ type: 'text', text: 'added' }], parent_guid: 'blk1', record }));
  select.value = '1';
  fire(select, 'change');
  await settle();
  select.value = '0';
  fire(select, 'change');
  await settle();
  assert.equal(textarea.value, 'mermaid\nx\nadded');
});

// Holds every call of obj[name], or only the nth one, until the returned release() runs.
function hold(obj, name, nth) {
  const original = obj[name];
  let release;
  let calls = 0;
  const held = new Promise((r) => { release = r; });
  obj[name] = async (...args) => {
    calls += 1;
    if (nth === undefined || calls === nth) await held;
    return original.apply(obj, args);
  };
  return release;
}

// crypto.subtle.digest lives on the prototype: deleting the held copy restores it.
function holdDigest(t, nth) {
  t.after(() => { delete crypto.subtle.digest; });
  return hold(crypto.subtle, 'digest', nth);
}

const reselect = (index) => {
  const { select } = grab();
  select.value = String(index);
  fire(select, 'change');
};

// A panel on one page with another page to switch to.
async function twoPages() {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'page one']);
  const other = makeRecord();
  other.guid = 'rec2';
  const otherBlock = makeBlock(other, ['d2', 'page two'], { guid: 'o1' });
  const env = setup({ record, consent: true });
  env.ui.getPanels = () => [env.panel, { getActiveRecord: () => other }];
  await settle();
  autoBox().checked = false;
  return { ...env, record, block, other, otherBlock };
}

test('a block load overtaken by Switch neither writes nor unlocks while the page lists', async () => {
  const { block, other } = await twoPages();
  const releaseOld = hold(block, 'getTreeContext');
  reselect(0);
  const releaseList = hold(other, 'getLineItems');
  fire(grab().switchBtn, 'click');
  releaseOld();
  await settle();
  assert.deepEqual(controlLocks(), Array(6).fill(true));
  releaseList();
  await settle();
  assert.equal(grab().textarea.value, 'd2\npage two');
});

test('a block load overtaken by Switch does not unlock an unloaded block', async () => {
  const { block, otherBlock } = await twoPages();
  const releaseOld = hold(block, 'getTreeContext');
  reselect(0);
  // The listing reads the new tree once; the second read is the panel's load.
  const releaseLoad = hold(otherBlock, 'getTreeContext', 2);
  fire(grab().switchBtn, 'click');
  await settle();
  releaseOld();
  await settle();
  assert.equal(grab().saveBtn.disabled, true);
  assert.equal(grab().textarea.value, 'mermaid\npage one');
  releaseLoad();
  await settle();
  assert.equal(grab().textarea.value, 'd2\npage two');
});

test('a block load overtaken while it hashes does not unlock the controls', async (t) => {
  const { other } = await twoPages();
  const releaseHash = holdDigest(t, 1);
  reselect(0);
  await settle();
  const releaseList = hold(other, 'getLineItems');
  fire(grab().switchBtn, 'click');
  releaseHash();
  await settle();
  assert.deepEqual(controlLocks(), Array(6).fill(true));
  releaseList();
  await settle();
});

test('a late load of a block picked earlier keeps the typed text', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'x']);
  makeBlock(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();
  const release = hold(block, 'getTreeContext');
  reselect(0);
  reselect(1);
  await settle();
  const { textarea } = grab();
  textarea.value = 'dot\ntyped';
  fire(textarea, 'input');
  release();
  await settle();
  assert.equal(textarea.value, 'dot\ntyped');
});

// The browser disables New while a block loads; this pins the counter itself.
test('a block load overtaken by New diagram keeps the starter source', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  const release = hold(block, 'getTreeContext');
  reselect(0);
  fire(grab().newBtn, 'click');
  release();
  await settle();
  assert.equal(grab().textarea.value, 'mermaid\ngraph LR\n  A --> B');
});

test('a preview overtaken while it rechecks the text shows no picture on the next block', async (t) => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  makeBlock(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();
  autoBox().checked = false;
  const { textarea, previewBtn, previewBox } = grab();
  textarea.value = 'mermaid\ny';
  const release = holdDigest(t, 2);
  fire(previewBtn, 'click');
  await settle();
  textarea.value = 'mermaid\nx'; // clean again, so the block switch does not ask
  reselect(1);
  await settle();
  release();
  await settle();
  assert.equal(previewBox.children.length, 0);
});

test('a change in another panel updates Switch', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const { ui, panel, events } = setup({ record, consent: true });
  ui.getPanels = () => [panel];
  await settle();
  const { switchBtn } = grab();
  assert.equal(switchBtn.disabled, true);
  ui.getPanels = () => [panel, { getActiveRecord: () => makeRecord() }];
  events.emit('panel.navigated', { panel: {} });
  assert.equal(switchBtn.disabled, false);
  ui.getPanels = () => [panel];
  events.emit('panel.closed', { panel: {} });
  assert.equal(switchBtn.disabled, true);
});

test('a change in another panel keeps Switch locked while the page lists', async () => {
  const { events, other } = await twoPages();
  const release = hold(other, 'getLineItems');
  fire(grab().switchBtn, 'click');
  events.emit('panel.navigated', { panel: {} });
  assert.equal(grab().switchBtn.disabled, true);
  release();
  await settle();
  assert.equal(grab().switchBtn.disabled, false);
});

test('a failed block listing shows the message and lets Switch retry', async () => {
  const { other } = await twoPages();
  const list = other.getLineItems;
  other.getLineItems = async () => { throw new Error('listing failed'); };
  fire(grab().switchBtn, 'click');
  await settle();
  const { error, switchBtn, saveBtn } = grab();
  assert.equal(error.hidden, false);
  assert.equal(error.textContent, 'listing failed');
  assert.equal(saveBtn.disabled, true);
  assert.equal(switchBtn.disabled, false);

  other.getLineItems = list;
  fire(switchBtn, 'click');
  await settle();
  assert.equal(grab().textarea.value, 'd2\npage two');
  assert.equal(error.hidden, true);
});

test('a Save that throws shows the message and unlocks', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  record.getLineItems = async () => { throw new Error('page read failed'); };
  fire(grab().saveBtn, 'click');
  await settle();
  const { error, saveBtn } = grab();
  assert.equal(error.textContent, 'page read failed');
  assert.equal(saveBtn.disabled, false);
});

test('consent is kept for the session when storage reads but cannot write', async () => {
  globalThis.localStorage.setItem = () => { throw new Error('quota'); };
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const { panel, state } = setup({ record });
  await settle();
  fire(grab().allow, 'click');
  await settle();
  mountPanel(panel, state);
  await settle();
  assert.equal(grab().consentBanner.hidden, true);
});

test('consent given elsewhere after mount counts and closes the banner', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record });
  await settle();
  store.set('dg-consent:https://kroki.io', '1');
  const { previewBtn, consentBanner } = grab();
  fire(previewBtn, 'click');
  await settle();
  assert.equal(fetches.length, 1);
  assert.equal(consentBanner.hidden, true);
});

test('consent withdrawn after mount gates requests and asks with the server named', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  store.clear();
  const { textarea, previewBtn, consentBanner } = grab();
  textarea.value = 'mermaid\ny';
  fire(previewBtn, 'click');
  await settle();
  assert.equal(fetches.length, 1, 'no request without consent');
  assert.equal(consentBanner.hidden, false);
  assert.equal(consentBanner.children[0].textContent, 'Send diagram text to https://kroki.io?');
});

test('the URL error comes back after another error is cleared', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  makeBlock(record, ['dot', 'second'], { guid: 'b2' });
  record.items.find((i) => i.guid === 'blk1-l1').segments = [{ type: 'mention', text: 'm' }];
  setup({ krokiUrl: 'http://kroki.io', record });
  await settle();
  assert.match(grab().error.textContent, /unsupported mention/);
  reselect(1);
  await settle();
  const { error } = grab();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /https/);
});

test('no size warning when the picture was not saved', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  autoBox().checked = false;
  let release;
  globalThis.fetch = async () => {
    await new Promise((r) => { release = r; });
    return svgResponse('<svg>' + 'a'.repeat(600_000) + '</svg>');
  };
  const { textarea, saveBtn, error } = grab();
  textarea.value = 'mermaid\nbig';
  fire(saveBtn, 'click');
  await settle();
  record.items.find((i) => i.guid === 'blk1-l1').segments = [{ type: 'text', text: 'newer' }];
  release();
  await settle();
  assert.equal(artifacts(record).length, 0);
  assert.doesNotMatch(error.textContent, /512 KiB/);
});

test('a panel mounted before any command uses the configured server', async (t) => {
  registerHooks({
    load: (url, context, next) => (url.endsWith('.css')
      ? { format: 'module', shortCircuit: true, source: 'export default ""' }
      : next(url, context)),
  });
  globalThis.AppPlugin = class {};
  t.after(() => { delete globalThis.AppPlugin; });
  const { Plugin } = await import('../src/plugin.js');
  const plugin = new Plugin();
  const ui = makeUi();
  ui.addCommandPaletteCommand = () => {};
  plugin.ui = ui;
  plugin.events = makeEvents();
  plugin.getConfiguration = () => ({ custom: { krokiUrl: 'http://kroki.example' } });
  plugin.onLoad();
  ui.panelTypes['diagram-editor']({ getElement: () => dom, setTitle() {} });
  assert.match(grab().error.textContent, /https/);
});

test('a Save that stops at consent drops the earlier error', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  setup({ krokiUrl: 'http://kroki.io', record });
  await settle();
  const { textarea, saveBtn } = grab();
  textarea.value = '';
  fire(saveBtn, 'click');
  await settle();
  textarea.value = 'mermaid\ny';
  fire(saveBtn, 'click');
  await settle();
  assert.match(grab().error.textContent, /Kroki server must use https/);
});
