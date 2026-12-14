import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { drawPage } from '../src/draw.js';
import { hash, artifactHtml } from '../src/source.js';
import { makeRecord, makeBlock, makeUi } from './fake-thymer.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const svgResponse = (svg = '<svg>drawn</svg>') => ({
  status: 200,
  headers: { get: () => 'image/svg+xml' },
  text: async () => svg,
});

test('drawPage() renders a block without an artifact and toasts the counts', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'graph TD']);
  const ui = makeUi();
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(url); return svgResponse(); };

  await drawPage(record, 'https://kroki.io', ui);

  assert.deepEqual(urls, ['https://kroki.io/mermaid/svg']);
  const art = record.items.find((i) => i.type === 'artifact');
  assert.ok(art, 'artifact created');
  assert.equal(art.artifact.title, 'mermaid');
  assert.equal(art.artifact.html, artifactHtml('<svg>drawn</svg>'));
  assert.equal(art.props['dg-src'], block.guid);
  assert.equal(art.props['dg-hash'], await hash('mermaid\ngraph TD'));
  assert.deepEqual(ui.toasts.map((t) => t.message), ['Drawn: 1, unchanged: 0, failed: 0']);
});

test('drawPage() leaves an up-to-date picture untouched', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'digraph{a->b}']);
  const sourceHash = await hash('dot\ndigraph{a->b}');
  record.items.push({
    type: 'artifact', guid: 'art1', props: { 'dg-src': block.guid, 'dg-hash': sourceHash },
    parent_guid: null, updateArtifact: async () => assert.fail('must not update'),
    setMetaProperties: async () => assert.fail('must not touch properties'),
  });
  const ui = makeUi();
  globalThis.fetch = async () => assert.fail('must not fetch');

  await drawPage(record, 'https://kroki.io', ui);
  assert.deepEqual(ui.toasts.map((t) => t.message), ['Drawn: 0, unchanged: 1, failed: 0']);
});

test('drawPage() counts blocks with no parsable body as unchanged', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid']); // type line only
  const ui = makeUi();
  globalThis.fetch = async () => assert.fail('must not fetch');

  await drawPage(record, 'https://kroki.io', ui);
  assert.deepEqual(ui.toasts.map((t) => t.message), ['Drawn: 0, unchanged: 1, failed: 0']);
});

test('drawPage() keeps the old picture when rendering fails and reports the first error', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'graph TD']);
  const old = {
    type: 'artifact', guid: 'art1', props: { 'dg-src': block.guid, 'dg-hash': 'stale' },
    parent_guid: null, updates: [],
    async updateArtifact(c) { this.updates.push(c); return true; },
  };
  record.items.push(old);
  const ui = makeUi();
  globalThis.fetch = async () => ({ status: 400, text: async () => 'bad text' });

  await drawPage(record, 'https://kroki.io', ui);
  assert.equal(old.updates.length, 0, 'failed block keeps its old picture');
  assert.deepEqual(old.props, { 'dg-src': block.guid, 'dg-hash': 'stale' });
  const [toast] = ui.toasts;
  assert.match(toast.message, /Drawn: 0, unchanged: 0, failed: 1/);
  assert.match(toast.message, /First error: .*400/);
});

test('drawPage() rejects an invalid server before any fetch', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const ui = makeUi();
  globalThis.fetch = async () => assert.fail('must not fetch');

  await drawPage(record, 'http://kroki.io', ui);
  assert.equal(ui.toasts.length, 1);
  assert.match(ui.toasts[0].message, /https/);
});

test('drawPage() toasts a summary on a page with no diagrams', async () => {
  const record = makeRecord();
  const ui = makeUi();
  await drawPage(record, 'https://kroki.io', ui);
  assert.deepEqual(ui.toasts.map((t) => t.message), ['Drawn: 0, unchanged: 0, failed: 0']);
});

test('drawPage() counts unsupported block segments as failed', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'graph TD']);
  record.items.push({
    type: 'text', guid: 'bad-seg', parent_guid: block.guid,
    segments: [{ type: 'mention', text: 'u1' }],
  });
  const ui = makeUi();
  globalThis.fetch = async () => assert.fail('must not fetch');

  await drawPage(record, 'https://kroki.io', ui);
  assert.match(ui.toasts[0].message, /Drawn: 0, unchanged: 0, failed: 1/);
});