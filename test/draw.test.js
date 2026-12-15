import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { drawPage } from '../src/draw.js';
import { hash, artifactHtml } from '../src/source.js';
import { makeRecord, makeBlock, makeUi } from './fake-thymer.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const allow = async () => true;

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

  await drawPage(record, 'https://kroki.io', ui, allow);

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

  await drawPage(record, 'https://kroki.io', ui, allow);
  assert.deepEqual(ui.toasts.map((t) => t.message), ['Drawn: 0, unchanged: 1, failed: 0']);
});

test('drawPage() counts blocks with no parsable body as unchanged', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid']); // type line only
  const ui = makeUi();
  globalThis.fetch = async () => assert.fail('must not fetch');

  await drawPage(record, 'https://kroki.io', ui, allow);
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

  await drawPage(record, 'https://kroki.io', ui, allow);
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

  await drawPage(record, 'http://kroki.io', ui, allow);
  assert.equal(ui.toasts.length, 1);
  assert.match(ui.toasts[0].message, /https/);
});

test('drawPage() toasts a summary on a page with no diagrams', async () => {
  const record = makeRecord();
  const ui = makeUi();
  await drawPage(record, 'https://kroki.io', ui, allow);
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
  let fetched = 0;
  globalThis.fetch = async () => { fetched += 1; return svgResponse(); };

  await drawPage(record, 'https://kroki.io', ui, allow);
  assert.equal(fetched, 0, 'a bad segment must not reach Kroki');
  assert.match(ui.toasts[0].message, /Drawn: 0, unchanged: 0, failed: 1/);
});

test('drawPage() asks consent once for a non-loopback server with work to do', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  makeBlock(record, ['dot', 'digraph{a->b}']);
  const ui = makeUi();
  const asked = [];
  globalThis.fetch = async () => svgResponse();

  await drawPage(record, 'https://kroki.io/', ui, async (origin) => { asked.push(origin); return true; });
  assert.deepEqual(asked, ['https://kroki.io']);
});

test('drawPage() declines everything when consent is refused', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const ui = makeUi();
  globalThis.fetch = async () => assert.fail('must not fetch');

  await drawPage(record, 'https://kroki.io', ui, async () => false);
  assert.deepEqual(ui.toasts.map((t) => t.message), ['Cancelled: consent declined.']);
});

test('drawPage() skips consent on loopback servers and when nothing needs rendering', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const ui = makeUi();
  globalThis.fetch = async () => svgResponse();
  await drawPage(record, 'http://localhost:8000', ui, async () => assert.fail('no consent on loopback'));

  const fresh = makeRecord();
  const block = makeBlock(fresh, ['dot', 'digraph{a->b}']);
  fresh.items.push({
    type: 'artifact', guid: 'art1', props: { 'dg-src': block.guid, 'dg-hash': await hash('dot\ndigraph{a->b}') },
    parent_guid: null,
  });
  const ui2 = makeUi();
  globalThis.fetch = async () => assert.fail('must not fetch');
  await drawPage(fresh, 'https://kroki.io', ui2, async () => assert.fail('no consent when up to date'));
});

test('drawPage() renders with bounded concurrency of 3', async () => {
  const record = makeRecord();
  for (let i = 0; i < 6; i += 1) makeBlock(record, [`mermaid`, `graph TD; n${i}`]);
  const ui = makeUi();

  let inFlight = 0;
  let maxInFlight = 0;
  const released = [];
  globalThis.fetch = async () => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    return new Promise((resolve) => {
      released.push(() => { inFlight -= 1; resolve(svgResponse()); });
    });
  };

  let done = false;
  const pending = drawPage(record, 'https://kroki.io', ui, allow);
  pending.then(() => { done = true; });
  // crypto.subtle.digest settles on a later turn per block; wait for the workers.
  for (let i = 0; i < 100 && inFlight < 3; i += 1) await new Promise((r) => setTimeout(r, 1));
  assert.equal(inFlight, 3, 'three requests in flight at once');
  // Release every held response round by round until the draw finishes.
  for (let i = 0; !done && i < 50; i += 1) {
    await new Promise((r) => setImmediate(r));
    const batch = released.splice(0);
    assert.ok(batch.length > 0 || done, 'progress continues until the draw ends');
    for (const release of batch) release();
  }
  await pending;
  assert.equal(maxInFlight, 3, 'never more than three concurrent');
  assert.match(ui.toasts[0].message, /Drawn: 6/);
});

test('drawPage() reads the page once to plan', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'digraph{a->b}']);
  record.items.push({
    type: 'artifact', guid: 'art1', props: { 'dg-src': block.guid, 'dg-hash': await hash('dot\ndigraph{a->b}') },
    parent_guid: null,
  });
  const read = record.getLineItems;
  let reads = 0;
  record.getLineItems = async (expand) => { reads += 1; return read(expand); };

  await drawPage(record, 'https://kroki.io', makeUi(), allow);
  assert.equal(reads, 1);
});

test('drawPage() counts no size warning for a picture it could not save', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  record.failMeta = true;
  const ui = makeUi();
  globalThis.fetch = async () => svgResponse('<svg>' + 'a'.repeat(600_000) + '</svg>');

  await drawPage(record, 'https://kroki.io', ui, allow);
  assert.match(ui.toasts[0].message, /Drawn: 0, unchanged: 0, failed: 1/);
  assert.doesNotMatch(ui.toasts[0].message, /warnings/);
});

test('drawPage() halts the queue on HTTP 429 and counts halted blocks as failed', async () => {
  const record = makeRecord();
  for (let i = 0; i < 6; i += 1) makeBlock(record, ['mermaid', `graph TD; n${i}`]);
  const ui = makeUi();
  let fetches = 0;
  globalThis.fetch = async () => {
    fetches += 1;
    return { status: 429, text: async () => 'rate limited' };
  };

  await drawPage(record, 'https://kroki.io', ui, allow);
  assert.ok(fetches <= 3, `only the in-flight batch ran (${fetches} fetches)`);
  assert.match(ui.toasts[0].message, /Drawn: 0, unchanged: 0, failed: 6/);
});

test('drawPage() warns above 512 KiB but still saves, and refuses above 2 MiB', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'small']);
  makeBlock(record, ['dot', 'wide']);
  makeBlock(record, ['d2', 'huge']);
  const ui = makeUi();
  globalThis.fetch = async (url) => {
    if (url.endsWith('/mermaid/svg')) return svgResponse('<svg>ok</svg>');
    if (url.endsWith('/dot/svg')) return svgResponse('<svg>' + 'é'.repeat(300_000) + '</svg>'); // ~600 KB of UTF-8
    return svgResponse('<svg>' + 'a'.repeat(2_097_152) + '</svg>'); // over the 2 MiB cap
  };

  await drawPage(record, 'https://kroki.io', ui, allow);
  const [toast] = ui.toasts;
  assert.match(toast.message, /Drawn: 2, unchanged: 0, failed: 1/);
  assert.match(toast.message, /; 1 warnings/);
  assert.match(toast.message, /First error: Picture is over the 2 MiB limit \(\d+ bytes\)$/);
  const arts = record.items.filter((i) => i.type === 'artifact');
  assert.equal(arts.length, 2, 'refused block saved nothing');
});
const failing = (status) => ({ status, headers: { get: () => '' }, text: async () => 'down' });

test('drawPage() retries a 503 once and counts the block as drawn', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  const ui = makeUi();
  let calls = 0;
  globalThis.fetch = async () => (++calls === 1 ? failing(503) : svgResponse());

  await drawPage(record, 'https://kroki.io', ui, allow, 0);
  assert.equal(calls, 2);
  assert.deepEqual(ui.toasts.map((t) => t.message), ['Drawn: 1, unchanged: 0, failed: 0']);
});

test('drawPage() retries a network failure once', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  const ui = makeUi();
  let calls = 0;
  globalThis.fetch = async () => { if (++calls === 1) throw new TypeError('fetch failed'); return svgResponse(); };

  await drawPage(record, 'https://kroki.io', ui, allow, 0);
  assert.equal(calls, 2);
  assert.match(ui.toasts[0].message, /Drawn: 1, unchanged: 0, failed: 0/);
});

test('drawPage() reports one failure after two 503 answers', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  const ui = makeUi();
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return failing(503); };

  await drawPage(record, 'https://kroki.io', ui, allow, 0);
  assert.equal(calls, 2);
  assert.match(ui.toasts[0].message, /Drawn: 0, unchanged: 0, failed: 1/);
});

test('drawPage() does not retry a 400 or a timeout', async () => {
  for (const reply of [() => failing(400), () => { throw new DOMException('timeout', 'AbortError'); }]) {
    const record = makeRecord();
    makeBlock(record, ['mermaid', 'graph TD']);
    let calls = 0;
    globalThis.fetch = async () => { calls += 1; return reply(); };
    await drawPage(record, 'https://kroki.io', makeUi(), allow, 0);
    assert.equal(calls, 1);
  }
});

test('drawPage() does not retry once a 429 has halted the queue', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'a']);
  makeBlock(record, ['dot', 'b'], { guid: 'b2' });
  const ui = makeUi();
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (url.endsWith('/mermaid/svg')) { await new Promise((r) => setTimeout(r, 5)); return failing(503); }
    return failing(429);
  };

  await drawPage(record, 'https://kroki.io', ui, allow, 20);
  assert.deepEqual(calls.sort(), ['https://kroki.io/dot/svg', 'https://kroki.io/mermaid/svg']);
  assert.match(ui.toasts[0].message, /failed: 2/);
});
