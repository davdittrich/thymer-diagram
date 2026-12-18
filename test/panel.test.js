import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { mountPanel } from '../src/panel.js';
import { svgDataUri, hash } from '../src/source.js';
import { makeRecord, makeItem, makeBlock, makeDiagram, makeUi, makeEvents, textSegs, makeEl, fire, findByClass, findByText } from './fake-thymer.js';


const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Let mountPanel's async diagram loading and crypto digests settle.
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
let docListeners;
let caretLine; // the element Thymer marks with .listitem-with-caret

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
  docListeners = {};
  caretLine = null;
  globalThis.document = {
    createElement: makeEl,
    addEventListener(type, fn) { (docListeners[type] ??= new Set()).add(fn); },
    removeEventListener(type, fn) { docListeners[type]?.delete(fn); },
    querySelector: (selector) => (selector === '.listitem-with-caret[data-guid]' ? caretLine : null),
  };
  installStorage();
  fetches = [];
  globalThis.fetch = async (url) => { fetches.push(url); return svgResponse(); };
});

// Every mounted panel closes with its test: its debounce timer and in-flight render must not outlive it.
const mounted = [];

afterEach(() => {
  for (const { events, panel } of mounted.splice(0)) events.emit('panel.closed', { panel });
  globalThis.document = originals.document;
  if (originals.localStorage) Object.defineProperty(globalThis, 'localStorage', originals.localStorage);
  else delete globalThis.localStorage;
  globalThis.fetch = originals.fetch;
});

function setup({ krokiUrl = 'https://kroki.io', record, consent, newDiagram } = {}) {
  if (consent) store.set(`dg-consent:${new URL(krokiUrl).origin}`, '1');
  const events = makeEvents();
  const ui = makeUi();
  const panel = {
    titles: [],
    getElement: () => dom,
    setTitle(title) { this.titles.push(title); },
  };
  const state = { activeRecord: record ?? null, krokiUrl, ui, events, consentMemory: new Set(), ...(newDiagram ? { newDiagram } : {}) };
  mountPanel(panel, state);
  mounted.push({ events, panel });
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

// A diagram fixture: an artifact line whose dg-code is the given lines.
const diagram = (record, lines, opts) => makeDiagram(record, lines.join('\n'), opts);
const removeItem = (record, item) => record.items.splice(record.items.indexOf(item), 1);
const setCode = (record, guid, code) => { record.items.find((i) => i.guid === guid).props['dg-code'] = code; };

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

test('mounts with a title and lists diagram artifacts, auto-selecting the first', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'graph TD']);
  diagram(record, ['dot', 'digraph{a->b}'], { guid: 'b2' });
  const { panel } = setup({ record });
  await settle();

  const { select, textarea, status } = grab();
  assert.deepEqual(panel.titles, ['Diagrams as Code']);
  assert.equal(status.textContent, 'https://kroki.io');
  assert.deepEqual(select.children.map((o) => o.textContent), ['#1 mermaid', '#2 dot']);
  assert.equal(select.value, '0');
  assert.equal(textarea.value, 'mermaid\ngraph TD');

  // Switching diagrams loads that diagram's source.
  select.value = '1';
  fire(select, 'change');
  await settle();
  assert.equal(textarea.value, 'dot\ndigraph{a->b}');
});

test('typed code blocks are never listed; they only raise the Run Draw hint', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'typed one'], { guid: 't1' });
  makeBlock(record, ['dot', 'typed two'], { guid: 't2' });
  makeBlock(record, ['notatype', 'x'], { guid: 't3' });
  makeDiagram(record, 'Mermaid \ngraph TD', { guid: 'd1' });
  setup({ record });
  await settle();

  const { select, status, textarea } = grab();
  assert.deepEqual(select.children.map((o) => o.textContent), ['#1 mermaid']);
  assert.equal(textarea.value, 'Mermaid \ngraph TD');
  assert.ok(status.textContent.startsWith('https://kroki.io'), 'the status line still shows the origin');
  assert.ok(status.textContent.endsWith('Run Draw to convert 2 code block(s).'));
});

test('no typed code blocks: the status line is the origin alone', async () => {
  const record = makeRecord();
  makeBlock(record, ['notatype', 'x']);
  setup({ record });
  await settle();
  assert.equal(grab().status.textContent, 'https://kroki.io');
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

test('a diagram deleted before it loads shows an error and disables Preview and Save but not New diagram', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  const second = diagram(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();
  removeItem(record, second);
  reselect(1);
  await settle();

  const { textarea, error, previewBtn, saveBtn, newBtn } = grab();
  assert.equal(textarea.value, '');
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /deleted/);
  assert.equal(previewBtn.disabled, true);
  assert.equal(saveBtn.disabled, true);
  assert.equal(newBtn.disabled, false, 'New diagram stays clickable to escape a missing diagram');
});

test('shows an error banner for an invalid Kroki URL', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  setup({ krokiUrl: 'http://kroki.io', record });
  await settle();
  const { status, error } = grab();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /https/);
  assert.notEqual(status.textContent, 'http://kroki.io');
});

test('asks consent for non-loopback servers and stores an acceptance', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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
  assert.equal(fetches.length, 1, 'Allow renders the current diagram');
});

test('declined consent is not stored and keeps requests gated', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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
  diagram(record, ['mermaid', 'x']);
  setup({ krokiUrl: 'http://localhost:8000', record });
  await settle();

  assert.equal(grab().consentBanner.hidden, true);
  assert.equal(fetches.length, 1, 'auto-preview ran without a banner');
});

test('auto-preview debounces typing by 800 ms and renders once', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'graph TD']);
  setup({ record, consent: true });
  await settle();
  assert.equal(fetches.length, 1, 'initial diagram render');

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
  const art = diagram(record, ['mermaid', 'graph TD']);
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
  assert.equal(artifacts(record).length, 1);
  assert.equal(art.artifact.title, 'mermaid');
  assert.equal(art.props['dg-code'], 'mermaid\ngraph TD');
  assert.equal(art.props['dg-hash'], await hash('mermaid\ngraph TD'));
});

test('clearing the editor clears the preview without calling Kroki', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'graph TD']);
  setup({ record, consent: true });
  await settle();

  const { textarea, previewBtn, previewBox } = grab();
  textarea.value = '';
  fire(previewBtn, 'click');
  await settle();
  assert.equal(previewBox.children.length, 0);
  assert.equal(fetches.length, 1, 'no new request for unparsable text');
});

// Data-loss guard: without consent a Save must change nothing on the page.
const untouched = (record) => {
  assert.deepEqual([record.calls.metas.length, record.calls.updates.length, record.calls.deletes.length], [0, 0, 0]);
  assert.equal((record.calls.creates ?? []).length, 0);
};

test('Save without consent changes nothing on the page and the editor stays dirty', async () => {
  const record = makeRecord();
  const art = diagram(record, ['mermaid', 'graph TD']);
  setup({ record }); // no consent
  await settle();

  const { saveBtn, textarea, consentBanner, select } = grab();
  textarea.value = 'mermaid\nedited';
  fire(textarea, 'input');
  consentBanner.hidden = true; // the user declined earlier
  fire(saveBtn, 'click');
  await settle();
  assert.equal(fetches.length, 0, 'no Kroki request without consent');
  untouched(record);
  assert.equal(art.props['dg-code'], 'mermaid\ngraph TD');
  assert.equal(consentBanner.hidden, false, 'the banner asks again');
  assert.equal(textarea.value, 'mermaid\nedited', 'editor text kept');
  select.value = '0';
  fire(select, 'change');
  assert.equal(grab().promptBar.hidden, false, 'still dirty: leaving asks Discard or Stay');
});

test('Save of a new diagram without consent creates nothing', async () => {
  const record = makeRecord();
  setup({ record });
  await settle();
  fire(grab().saveBtn, 'click');
  await settle();
  untouched(record);
  assert.equal(record.items.length, 0);
  assert.equal(grab().consentBanner.hidden, false);
});

test('Save refuses payloads over the 2 MiB cap and keeps the buffer', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  globalThis.fetch = async () => svgResponse('<svg>' + 'a'.repeat(2_097_152) + '</svg>');
  setup({ record, consent: true });
  await settle();

  const { saveBtn, textarea, error } = grab();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /^Picture is over the 2 MiB limit \(\d+ bytes\); the picture was not saved\.$/);
  assert.equal(textarea.value, 'mermaid\nx', 'typed buffer kept');
  untouched(record);
});

test('Save reports a render failure and keeps the old picture', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'graph TD']);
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
  untouched(record);
  assert.equal(artifacts(record)[0].props['dg-code'], 'mermaid\ngraph TD', 'the stored code stays');
});

// Data-loss guard: Save renders first, so a render failure writes nothing.
test('a render failure on a new diagram creates and changes nothing', async () => {
  const record = makeRecord();
  setup({ record, consent: true });
  await settle();
  globalThis.fetch = async () => ({ status: 500, text: async () => 'boom' });
  const { saveBtn, textarea, error } = grab();
  textarea.value = 'mermaid\nfresh'; // cache miss
  fire(saveBtn, 'click');
  await settle();
  assert.match(error.textContent, /500/);
  untouched(record);
  assert.equal(record.items.length, 0);
  assert.equal(textarea.value, 'mermaid\nfresh');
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

// A note line element (outside the panel unless `inside`).
const noteLine = (guid, { inside = false } = {}) => {
  const line = makeEl('div');
  line.nodeType = 1;
  line.matches = (selector) => selector === '.listitem[data-guid]';
  line.getAttribute = () => guid;
  if (inside) dom.appendChild(line);
  return line;
};
const emit = (type, event = {}) => { for (const fn of docListeners[type] ?? []) fn(event); };
// The user clicks into this note line (the event path runs from a child up to the line).
const caretIn = (guid, opts) => emit('pointerdown', { composedPath: () => [{ nodeType: 3 }, noteLine(guid, opts)] });
// The user types or moves with the keys: Thymer marks the caret line.
const caretKey = (guid) => { caretLine = noteLine(guid); emit('keyup'); };

test('Save on a new diagram goes after the note line the caret was last in', async () => {
  const record = makeRecord();
  const lines = ['l1', 'l2', 'l3'].map((g) => makeItem(g, 'text', { segments: textSegs(g), record }));
  record.items.push(...lines);
  setup({ record, consent: true });
  await settle();

  caretIn('l1');
  caretIn('l2');
  caretIn('l3', { inside: true }); // a click inside the panel itself is not a note position
  fire(grab().saveBtn, 'click');
  await settle();

  const art = artifacts(record)[0];
  assert.equal(record.items.indexOf(art), record.items.indexOf(lines[1]) + 1);
});

test('Save on a new diagram follows the caret moved with the keys', async () => {
  const record = makeRecord();
  const lines = ['l1', 'l2', 'l3'].map((g) => makeItem(g, 'text', { segments: textSegs(g), record }));
  record.items.push(...lines);
  caretLine = noteLine('l1'); // already there when the panel opens
  setup({ record, consent: true });
  await settle();

  caretKey('l3');
  fire(grab().saveBtn, 'click');
  await settle();
  assert.equal(record.items.indexOf(artifacts(record)[0]), record.items.indexOf(lines[2]) + 1);
});

test('a caret line that is already marked when the panel opens counts', async () => {
  const record = makeRecord();
  const lines = ['l1', 'l2'].map((g) => makeItem(g, 'text', { segments: textSegs(g), record }));
  record.items.push(...lines);
  caretLine = noteLine('l2');
  setup({ record, consent: true });
  await settle();
  fire(grab().saveBtn, 'click');
  await settle();
  assert.equal(record.items.indexOf(artifacts(record)[0]), 2);
});

test('Save on a new diagram goes to the top when the caret never entered the note', async () => {
  const record = makeRecord();
  record.items.push(makeItem('l1', 'text', { segments: textSegs('l1'), record }));
  setup({ record, consent: true });
  await settle();

  fire(grab().saveBtn, 'click');
  await settle();
  assert.equal(record.items.indexOf(artifacts(record)[0]), 0);
});

test('closing the panel removes its caret listeners', async () => {
  const record = makeRecord();
  const { events, panel } = setup({ record, consent: true });
  await settle();
  assert.deepEqual([docListeners.pointerdown.size, docListeners.keyup.size], [1, 1]);
  events.emit('panel.closed', { panel });
  assert.deepEqual([docListeners.pointerdown.size, docListeners.keyup.size], [0, 0]);
});

test('Save on a new diagram creates one artifact line, binds it, and never duplicates on retry', async () => {
  const record = makeRecord();
  setup({ record, consent: true });
  await settle();

  const { saveBtn, textarea, select } = grab();
  fire(saveBtn, 'click');
  await settle();

  assert.equal(record.items.filter((i) => i.type === 'block').length, 0, 'no code block is written');
  assert.equal(artifacts(record).length, 1, 'exactly one artifact created');
  const art = artifacts(record)[0];
  assert.equal(art.props['dg-code'], 'mermaid\ngraph LR\n  A --> B');
  assert.equal(art.props['dg-hash'], await hash('mermaid\ngraph LR\n  A --> B'));
  assert.equal(art.artifact.title, 'mermaid');
  assert.deepEqual(select.children.map((o) => o.textContent), ['#1 mermaid']);

  textarea.value = 'mermaid\ngraph LR\n  A --> C';
  fire(saveBtn, 'click'); // retry must update, not create another artifact
  await settle();
  assert.equal(artifacts(record).length, 1);
  assert.equal(record.calls.creates.length, 1);
  assert.equal(art.props['dg-code'], 'mermaid\ngraph LR\n  A --> C');
  assert.equal(grab().promptBar.hidden, true, 'no false conflict');
});

test('switching diagrams with unsaved edits asks Discard or Stay', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'first']);
  diagram(record, ['dot', 'second'], { guid: 'b2' });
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
  assert.equal(select.value, '0', 'the view snaps back to the loaded diagram');

  select.value = '1';
  fire(select, 'change');
  fire(promptButton('Discard'), 'click');
  await settle();
  assert.equal(textarea.value, 'dot\nsecond');
});

test('Switch to current page reloads from another panel and stays gated on edits', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'page one']);
  const other = makeRecord();
  other.guid = 'rec2';
  diagram(other, ['d2', 'page two']);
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
  setCode(record, 'dia1', 'mermaid\nedited elsewhere'); // external edit
}

// (A diagram that cannot load keeps New diagram usable: see the deleted-diagram test near the top.)
test('a second Save without external edits does not raise a conflict', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'graph TD']);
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
  diagram(record, ['mermaid', 'original']);
  setup({ record, consent: true });
  await settle();
  externalEdit(record);

  const { saveBtn, textarea, promptBar } = grab();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false);
  assert.match(findByText(promptBar, 'span', 'The diagram changed outside the panel.')?.textContent ?? '', /changed outside/);
  // Data-loss guard: the expect conflict writes nothing.
  assert.equal(record.calls.metas.length, 0, 'Save aborted before writing');
  assert.equal(record.calls.updates.length, 0);

  fire(promptButton('Reload'), 'click');
  await settle();
  assert.equal(textarea.value, 'mermaid\nedited elsewhere', 'Reload loads the live text');
});

test('Overwrite pushes the buffer through despite a conflict', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'original']);
  setup({ record, consent: true });
  await settle();
  externalEdit(record);

  const { saveBtn } = grab();
  fire(saveBtn, 'click');
  await settle();
  fire(promptButton('Overwrite'), 'click');
  await settle();
  assert.ok(record.calls.metas.some((c) => c.props['dg-code'] === 'mermaid\noriginal'),
    'the panel buffer wins the overwrite');
  assert.equal(artifacts(record)[0].props['dg-code'], 'mermaid\noriginal');
});

test('Save on a diagram deleted from the page offers Create new or Cancel', async () => {
  const record = makeRecord();
  const art = diagram(record, ['mermaid', 'temp']);
  setup({ record, consent: true });
  await settle();

  removeItem(record, art);

  const { saveBtn, promptBar } = grab();
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false);
  assert.match(findByText(promptBar, 'span', 'The diagram was deleted on the page.')?.textContent ?? '', /deleted/);
  untouched(record);

  fire(promptButton('Cancel'), 'click');
  assert.equal(artifacts(record).length, 0);

  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false, 'the second Save asks again');
  fire(promptButton('Create new'), 'click');
  await settle();
  assert.equal(artifacts(record).length, 1, 'Create new writes a fresh artifact');
  assert.equal(artifacts(record)[0].props['dg-code'], 'mermaid\ntemp');
  assert.deepEqual(grab().select.children.map((o) => o.textContent), ['#1 mermaid']);
});

test('Create new after a deleted-diagram prompt deselects the old entry, also when the save then fails', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'first']);
  const second = diagram(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();
  const { select, saveBtn, error } = grab();
  select.value = '1';
  fire(select, 'change');
  await settle();
  assert.equal(select.value, '1', 'control: the second entry is selected');
  removeItem(record, second);

  grab().textarea.value = 'dot\nedited'; // a new hash: the preview cache cannot serve the save
  fire(saveBtn, 'click');
  await settle();
  globalThis.fetch = async () => { throw new Error('render down'); }; // the new save stops after the prompt
  fire(promptButton('Create new'), 'click');
  await settle();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /cannot reach server/);
  assert.equal(select.value, '', 'no entry stays selected for a diagram that is gone');
  assert.equal(artifacts(record).length, 1, 'nothing created');
});

test('closing the panel aborts an in-flight preview and unsubscribes', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'graph TD']);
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
  diagram(record, ['mermaid', 'mine']);
  const other = makeRecord();
  const { state } = setup({ record, consent: true });
  await settle();
  state.activeRecord = other; // the Edit command ran on another page

  const { textarea, saveBtn } = grab();
  textarea.value = 'mermaid\nedited';
  fire(saveBtn, 'click');
  await settle();
  assert.equal(artifacts(record).length, 1);
  assert.equal(artifacts(record)[0].props['dg-code'], 'mermaid\nedited');
  assert.equal(other.items.length, 0);
});

test('a later config change does not redirect diagram text past consent', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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

test('a double click on Save creates one artifact', async () => {
  const record = makeRecord();
  // The app writes slowly: the second click lands before the first artifact exists.
  const createLineItem = record.createLineItem;
  record.createLineItem = async (...args) => { await sleep(5); return createLineItem(...args); };
  setup({ record, consent: true });
  await settle();

  const { saveBtn } = grab();
  fire(saveBtn, 'click');
  fire(saveBtn, 'click');
  await settle();
  await settle();
  assert.equal(record.calls.creates.length, 1);
  assert.equal(artifacts(record).length, 1);
});

test('Save, New, select and Switch are disabled while a Save runs', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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
  test(`Save of ${kind} diagram writes one snapshot of the text while typing goes on`, async () => {
    const record = makeRecord();
    if (lines) diagram(record, lines);
    setup({ record, consent: true });
    await settle();
    autoBox().checked = false;

    const { textarea, saveBtn } = grab();
    textarea.value = 'mermaid\nsaved';
    fire(saveBtn, 'click');
    textarea.value = 'mermaid\ntyped later';
    fire(textarea, 'input');
    await settle();
    assert.equal(artifacts(record)[0].props['dg-code'], 'mermaid\nsaved');
    assert.equal(artifacts(record)[0].props['dg-hash'], await hash('mermaid\nsaved'));
  });
}

test('typing during Save does not cancel the picture save', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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
  assert.equal(record.calls.updates.length, 1, 'the picture was saved');
  assert.equal(artifacts(record)[0].props['dg-hash'], await hash('mermaid\nchanged'));
});

// Observes the write order through the fake: code with a null hash, the picture, then the hash.
function logWrites(item) {
  const log = [];
  const setMeta = item.setMetaProperties;
  const update = item.updateArtifact;
  item.setMetaProperties = async (p) => { log.push(['meta', { ...p }]); return setMeta(p); };
  item.updateArtifact = async (c) => { log.push(['update', { ...c }]); return update(c); };
  return log;
}

test('Save writes the code with a null hash first, then the picture, then the hash', async () => {
  const record = makeRecord();
  const art = diagram(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  const log = logWrites(art);
  const { textarea, saveBtn } = grab();
  textarea.value = 'mermaid\nnew code';
  fire(saveBtn, 'click');
  await settle();
  const newHash = await hash('mermaid\nnew code');
  assert.deepEqual(log.map(([kind, data]) => [kind, Object.keys(data).sort()]), [
    ['meta', ['dg-code', 'dg-hash']],
    ['update', ['html', 'title']],
    ['meta', ['dg-hash']],
  ]);
  assert.equal(log[0][1]['dg-code'], 'mermaid\nnew code');
  assert.equal(log[0][1]['dg-hash'], null);
  assert.equal(log[1][1].title, 'mermaid');
  assert.equal(log[2][1]['dg-hash'], newHash);
});

test('a failed picture update keeps the new code, the editor dirty, and a retry raises no conflict', async () => {
  const record = makeRecord();
  const art = diagram(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  const { textarea, saveBtn, error, promptBar, select } = grab();
  textarea.value = 'mermaid\nmine';
  fire(textarea, 'input');
  record.failUpdate = true;
  fire(saveBtn, 'click');
  await settle();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /could not update the artifact/);
  assert.equal(art.props['dg-code'], 'mermaid\nmine', 'the user code is stored');
  assert.equal(art.props['dg-hash'], null, 'the picture is marked outdated');
  assert.equal(textarea.value, 'mermaid\nmine');
  select.value = '0';
  fire(select, 'change');
  assert.equal(promptBar.hidden, false, 'the editor stays dirty');
  fire(promptButton('Stay'), 'click');

  record.failUpdate = false;
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, true, 'the retry is not a false conflict');
  assert.equal(art.props['dg-hash'], await hash('mermaid\nmine'));
  assert.equal(error.hidden, true);
  select.value = '0';
  fire(select, 'change');
  assert.equal(promptBar.hidden, true, 'clean after the retry');
});

test('New diagram deselects the old entry and updates Switch', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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
  diagram(record, ['mermaid', 'x']);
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
  diagram(record, ['mermaid', 'x']);
  setup({ krokiUrl: 'http://kroki.io', record });
  await settle();

  const { consentBanner, decline, previewBtn } = grab();
  fire(decline, 'click');
  fire(previewBtn, 'click');
  assert.equal(consentBanner.hidden, true);
});

test('a conflict prompt closes on Save, diagram switch and New diagram', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  diagram(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();
  const { saveBtn, select, newBtn, promptBar } = grab();
  const conflict = async (text) => {
    setCode(record, 'dia1', `mermaid\n${text}`);
    fire(saveBtn, 'click');
    await settle();
    assert.equal(promptBar.hidden, false);
  };

  await conflict('one');
  setCode(record, 'dia1', 'mermaid\nx');
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, true, 'Save');

  await conflict('two');
  select.value = '1';
  fire(select, 'change');
  assert.equal(promptBar.hidden, true, 'diagram switch');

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
  diagram(record, ['mermaid', 'x']);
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
  diagram(record, ['mermaid', 'page one']);
  const other = makeRecord();
  other.guid = 'rec2';
  diagram(other, ['d2', 'page two']);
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
  diagram(record, ['mermaid', 'x']);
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

// Data-loss guard: a diagram edited elsewhere while Save renders is never overwritten silently.
test('an external dg-code change while Save renders opens the Reload or Overwrite prompt and writes nothing', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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
  setCode(record, 'dia1', 'mermaid\nnewer');
  release();
  await settle();
  assert.equal(grab().promptBar.hidden, false);
  assert.match(findByText(grab().promptBar, 'span', 'The diagram changed outside the panel.')?.textContent ?? '', /changed outside/);
  assert.equal(record.calls.metas.length, 0);
  assert.equal(record.calls.updates.length, 0);
  assert.equal(artifacts(record)[0].props['dg-code'], 'mermaid\nnewer');
  for (const r of pending) r(); // the mount preview ends too, so its 30 s timer clears
});

test('a preview that succeeds later keeps the Save error', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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

test('Switch is enabled again after picking a diagram that is gone', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  const second = diagram(record, ['dot', 'second'], { guid: 'b2' });
  const other = makeRecord();
  other.guid = 'rec2';
  const { ui, panel } = setup({ record, consent: true });
  ui.getPanels = () => [panel, { getActiveRecord: () => other }];
  await settle();
  const { textarea, select, switchBtn } = grab();
  textarea.value = 'mermaid\ndirty';
  fire(textarea, 'input');
  removeItem(record, second);
  select.value = '1';
  fire(select, 'change');
  fire(promptButton('Discard'), 'click');
  await settle();
  assert.match(grab().error.textContent, /deleted/);
  assert.equal(switchBtn.disabled, false);
});

test('an edit while Preview hashes sends no request for the old text', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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

test('a panel gone while the diagram loads sends no diagram text', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  const { events, panel } = setup({ record, consent: true });
  dom.isConnected = false;
  events.emit('panel.closed', { panel });
  await settle();
  assert.equal(fetches.length, 0);
});

test('a retry after a failed write still asks about an external edit', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();

  const { saveBtn, textarea, promptBar } = grab();
  textarea.value = 'mermaid\nmine';
  record.failMeta = true;
  fire(saveBtn, 'click');
  await settle();
  record.failMeta = false;
  externalEdit(record);
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false);
  assert.equal(artifacts(record)[0].props['dg-code'], 'mermaid\nedited elsewhere');
});

test('Overwrite of unparsable text leaves no bypass for the next Save', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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
  assert.equal(artifacts(record)[0].props['dg-code'], 'mermaid\nedited elsewhere');
});

const controlLocks = () => {
  const { textarea, newBtn, previewBtn, saveBtn, select, switchBtn } = grab();
  return [textarea, newBtn, previewBtn, saveBtn, select, switchBtn].map((c) => c.disabled);
};

test('controls stay locked while the first load runs, but not while it renders', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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
  diagram(record, ['mermaid', 'x']);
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

test('a Save that changes the type relabels the selected entry from the new dg-code', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  diagram(record, ['mermaid', 'y'], { guid: 'b2' });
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
  diagram(record, ['mermaid', 'x']);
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

test('reselecting a diagram shows the code it has now', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  diagram(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();
  const { select, textarea } = grab();
  setCode(record, 'dia1', 'mermaid\nx\nadded');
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
  const block = diagram(record, ['mermaid', 'page one']);
  const other = makeRecord();
  other.guid = 'rec2';
  const otherBlock = diagram(other, ['d2', 'page two'], { guid: 'o1' });
  const env = setup({ record, consent: true });
  env.ui.getPanels = () => [env.panel, { getActiveRecord: () => other }];
  await settle();
  autoBox().checked = false;
  return { ...env, record, block, other, otherBlock };
}

test('a diagram load overtaken by Switch neither writes nor unlocks while the page lists', async () => {
  const { record, other } = await twoPages();
  const releaseOld = hold(record, 'getLineItems');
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

test('a diagram load overtaken by Switch does not unlock an unloaded diagram', async () => {
  const { record, other } = await twoPages();
  const releaseOld = hold(record, 'getLineItems');
  reselect(0);
  // The listing reads the new page once; the second read is the panel's load.
  const releaseLoad = hold(other, 'getLineItems', 2);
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

test('a late load of a diagram picked earlier keeps the typed text', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  diagram(record, ['dot', 'second'], { guid: 'b2' });
  setup({ record, consent: true });
  await settle();
  const release = hold(record, 'getLineItems', 1);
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

// The browser disables New while a diagram loads; this pins the counter itself.
test('a diagram load overtaken by New diagram keeps the starter source', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  setup({ record, consent: true });
  await settle();
  const release = hold(record, 'getLineItems');
  reselect(0);
  fire(grab().newBtn, 'click');
  release();
  await settle();
  assert.equal(grab().textarea.value, 'mermaid\ngraph LR\n  A --> B');
});

test('a preview overtaken while it rechecks the text shows no picture on the next block', async (t) => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  diagram(record, ['dot', 'second'], { guid: 'b2' });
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
  diagram(record, ['mermaid', 'x']);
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

test('a failed diagram listing shows the message and lets Switch retry', async () => {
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

test('a failed Switch clears the old page: editor, options and preview', async () => {
  const { other } = await twoPages();
  const before = grab();
  assert.equal(before.textarea.value, 'mermaid\npage one', 'control: the old page was loaded');
  assert.equal(before.select.children.length, 1);
  assert.equal(before.previewBox.children.length, 1);
  other.getLineItems = async () => { throw new Error('listing failed'); };

  fire(before.switchBtn, 'click');
  await settle();
  const { textarea, select, previewBox, error, saveBtn } = grab();
  assert.equal(textarea.value, '', 'no old text left to save onto the new page');
  assert.equal(select.children.length, 0);
  assert.equal(previewBox.children.length, 0);
  assert.equal(error.textContent, 'listing failed');
  assert.equal(saveBtn.disabled, true);
});

test('a failed first list read leaves Switch enabled and retries on the same page', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
  const list = record.getLineItems;
  record.getLineItems = async () => { throw new Error('listing failed'); };
  setup({ record, consent: true }); // no other panel: Switch has nothing but the retry
  await settle();
  const { error, switchBtn, textarea, saveBtn } = grab();
  assert.equal(error.textContent, 'listing failed');
  assert.equal(textarea.value, '');
  assert.equal(saveBtn.disabled, true);
  assert.equal(switchBtn.disabled, false, 'Switch is the retry');

  record.getLineItems = list;
  fire(switchBtn, 'click');
  await settle();
  assert.equal(grab().textarea.value, 'mermaid\nx', 'the same page loaded');
  assert.equal(error.hidden, true);
  assert.equal(switchBtn.disabled, true, 'nothing to switch to once the list loaded');
});

test('Reload after a create-save whose list refresh failed loads the live text of the bound diagram', async () => {
  const record = makeRecord();
  setup({ record, consent: true });
  await settle();
  const { textarea, saveBtn, error, promptBar } = grab();
  assert.equal(textarea.value, 'mermaid\ngraph LR\n  A --> B', 'control: authoring on an empty page');

  // The create succeeds, then the page read for the list refresh fails.
  const list = record.getLineItems;
  const create = record.createArtifact;
  record.createArtifact = async (...args) => {
    const art = await create(...args);
    record.getLineItems = async () => { throw new Error('listing failed'); };
    return art;
  };
  fire(saveBtn, 'click');
  await settle();
  assert.equal(error.textContent, 'listing failed');
  assert.equal(artifacts(record).length, 1, 'control: the artifact exists');
  const art = artifacts(record)[0];

  // Someone edits the bound diagram; the next Save finds a conflict and offers Reload.
  record.getLineItems = list;
  record.createArtifact = create;
  setCode(record, art.guid, 'mermaid\nedited elsewhere');
  fire(saveBtn, 'click');
  await settle();
  assert.equal(promptBar.hidden, false, 'control: the conflict prompt is up');
  fire(promptButton('Reload'), 'click');
  await settle();
  assert.equal(textarea.value, 'mermaid\nedited elsewhere', 'the bound diagram reloads');
  assert.equal(error.hidden, true, 'no "deleted" error');
});

test('a Save that throws shows the message and unlocks', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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
  diagram(record, ['mermaid', 'x']);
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
  diagram(record, ['mermaid', 'x']);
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
  diagram(record, ['mermaid', 'x']);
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
  diagram(record, ['mermaid', 'x']);
  const second = diagram(record, ['dot', 'second'], { guid: 'b2' });
  setup({ krokiUrl: 'http://kroki.io', record });
  await settle();
  removeItem(record, second);
  reselect(1);
  await settle();
  assert.match(grab().error.textContent, /deleted/);
  reselect(0);
  await settle();
  const { error } = grab();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /https/);
});

test('no size warning when the picture was not saved', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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
  setCode(record, 'dia1', 'mermaid\nnewer');
  release();
  await settle();
  assert.equal(record.calls.updates.length, 0);
  assert.doesNotMatch(error.textContent, /512 KiB/);
});

test('a panel mounted before any command uses the configured server', async (t) => {
  registerHooks({
    load: (url, context, next) => (url.endsWith('.css')
      ? { format: 'module', shortCircuit: true, source: 'export default ""' }
      : next(url, context)),
  });
  globalThis.AppPlugin = class {};
  t.after(() => { delete globalThis.AppPlugin; delete globalThis[Symbol.for('thymer.lineCommands')]; });
  const { Plugin } = await import('../src/plugin.js');
  const plugin = new Plugin();
  const ui = makeUi();
  ui.addCommandPaletteCommand = () => {};
  plugin.ui = ui;
  plugin.events = makeEvents();
  plugin.data = {};
  plugin.getGuid = () => 'p1';
  plugin.getWorkspaceGuid = () => 'w1';
  plugin.getConfiguration = () => ({ custom: { krokiUrl: 'http://kroki.example' } });
  plugin.onLoad();
  ui.panelTypes['diagram-editor']({ getElement: () => dom, setTitle() {} });
  assert.match(grab().error.textContent, /https/);
});

test('a Save that stops at consent drops the earlier error', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'x']);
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

// --- A diagram opened by a line command (state.newDiagram) ---

test('a new diagram from a line command opens in authoring mode with its text and renders nothing', async () => {
  const record = makeRecord();
  diagram(record, ['mermaid', 'graph TD']);
  const { state } = setup({ record, consent: true, newDiagram: { text: 'dot\n' } });
  await settle();

  const { textarea, saveBtn, select } = grab();
  assert.equal(textarea.value, 'dot\n');
  assert.equal(saveBtn.disabled, false);
  assert.equal(select.value, '', 'no listed diagram is selected');
  assert.equal(select.children.length, 1, 'the page diagrams stay listed');
  assert.equal(fetches.length, 0, 'no Kroki request before the user acts');
  assert.equal(state.newDiagram, null, 'taken once');
});

test('a new diagram on an empty page shows the given text and a clean editor', async () => {
  const record = makeRecord();
  setup({ record, newDiagram: { text: 'mermaid\n' } });
  await settle();
  assert.equal(grab().textarea.value, 'mermaid\n');
  assert.equal(grab().promptBar.hidden, true, 'the given text is the clean state: New diagram asks nothing');
});

test('a failed list read keeps the error path and shows no new diagram text', async () => {
  const record = makeRecord();
  record.getLineItems = async () => { throw new Error('list failed'); };
  setup({ record, newDiagram: { text: 'mermaid\n' } });
  await settle();
  const { error, textarea } = grab();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /list failed/);
  assert.equal(textarea.value, '');
});

test('Save of a command diagram goes after its afterGuid, not after the caret that the panel saw at mount', async () => {
  const record = makeRecord();
  const lines = ['l1', 'l2', 'l3'].map((g) => makeItem(g, 'text', { segments: textSegs(g), record }));
  record.items.push(...lines);
  caretLine = noteLine('l3'); // the caret line when the panel opens
  setup({ record, consent: true, newDiagram: { text: 'mermaid\ngraph LR\n  A --> B', anchor: { afterGuid: 'l1' } } });
  await settle();

  fire(grab().saveBtn, 'click');
  await settle();
  assert.equal(record.items.indexOf(artifacts(record)[0]), record.items.indexOf(lines[0]) + 1);
});

test('Save of a command diagram with a parentGuid goes first under that parent', async () => {
  const record = makeRecord();
  const parent = makeItem('p', 'text', { segments: textSegs('p'), record });
  const child = makeItem('c', 'text', { segments: textSegs('c'), parent_guid: 'p', record });
  record.items.push(parent, child);
  setup({ record, consent: true, newDiagram: { text: 'mermaid\ngraph LR\n  A --> B', anchor: { parentGuid: 'p' } } });
  await settle();

  fire(grab().saveBtn, 'click');
  await settle();
  const art = artifacts(record)[0];
  assert.equal(art.parent_guid, 'p');
  assert.equal(record.items.indexOf(art), record.items.indexOf(parent) + 1);
});

test('a note line the user points at after the panel opens still wins over the command anchor', async () => {
  const record = makeRecord();
  const lines = ['l1', 'l2'].map((g) => makeItem(g, 'text', { segments: textSegs(g), record }));
  record.items.push(...lines);
  setup({ record, consent: true, newDiagram: { text: 'mermaid\ngraph LR\n  A --> B', anchor: { afterGuid: 'l1' } } });
  await settle();

  caretIn('l2');
  fire(grab().saveBtn, 'click');
  await settle();
  assert.equal(record.items.indexOf(artifacts(record)[0]), record.items.indexOf(lines[1]) + 1);
});

test('a parent anchor from the command does not survive the user pointing at a line that is then gone', async () => {
  const record = makeRecord();
  const parent = makeItem('p', 'text', { segments: textSegs('p'), record });
  const child = makeItem('c', 'text', { segments: textSegs('c'), parent_guid: 'p', record });
  record.items.push(parent, child);
  setup({ record, consent: true, newDiagram: { text: 'mermaid\ngraph LR\n  A --> B', anchor: { parentGuid: 'p' } } });
  await settle();

  caretIn('gone'); // the user clicked a line that has since been deleted
  fire(grab().saveBtn, 'click');
  await settle();
  const art = artifacts(record)[0];
  assert.equal(art.parent_guid, null, 'the old parent no longer applies');
  assert.equal(record.items.indexOf(art), 0, 'Save goes to the top of the page');
});

test('Switch after a failed first read opens the other page without the command text or its anchor', async () => {
  const record = makeRecord();
  record.getLineItems = async () => { throw new Error('list failed'); };
  const { panel, ui } = setup({ record, consent: true, newDiagram: { text: 'mermaid\n', anchor: { afterGuid: 'l1' } } });
  await settle();

  const other = makeRecord();
  other.guid = 'rec2';
  other.items.push(makeItem('l1', 'text', { segments: textSegs('l1'), record: other }));
  ui.getPanels = () => [panel, { getActiveRecord: () => other }];
  fire(grab().switchBtn, 'click');
  await settle();
  assert.notEqual(grab().textarea.value, 'mermaid\n', 'the command text belongs to the first page');

  fire(grab().saveBtn, 'click');
  await settle();
  assert.deepEqual(other.calls.creates.map((c) => [c.parent, c.after]), [[null, null]], 'a guid of the first page anchors nothing here');
});

test('Switch to the same page after a failed first read keeps the command text and its anchor', async () => {
  const record = makeRecord();
  record.items.push(makeItem('l1', 'text', { segments: textSegs('l1'), record }));
  const read = record.getLineItems;
  let fail = true;
  record.getLineItems = async (...a) => { if (fail) throw new Error('list failed'); return read(...a); };
  const { panel, ui } = setup({ record, consent: true, newDiagram: { text: 'mermaid\ngraph LR\n  A --> B', anchor: { afterGuid: 'l1' } } });
  await settle();

  fail = false;
  ui.getPanels = () => [panel, { getActiveRecord: () => record }];
  fire(grab().switchBtn, 'click');
  await settle();
  assert.equal(grab().textarea.value, 'mermaid\ngraph LR\n  A --> B');
  fire(grab().saveBtn, 'click');
  await settle();
  assert.deepEqual(record.calls.creates.map((c) => [c.parent, c.after]), [[null, 'l1']]);
});
