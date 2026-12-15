import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagrams, picture, createBlock, writeBlock, savePicture } from '../src/page.js';
import { makeRecord, makeItem, makeBlock, textSegs } from './fake-thymer.js';

function mermaidBlock(record, { guid = 'blk1', parent_guid = null } = {}) {
  return makeItem(guid, 'block', {
    segments: [], parent_guid, record,
  });
}

test('diagrams() returns unstyled diagram blocks in tree order, loading trees first', async () => {
  const record = makeRecord();
  const blockA = mermaidBlock(record, { guid: 'a' });
  const quote = makeItem('q', 'quote', { segments: textSegs('note'), record });
  const blockB = mermaidBlock(record, { guid: 'b', parent_guid: 'q' });
  // Shuffled flat list (b before a, a's children before a): tree order must not follow it.
  record.items.push(
    blockB,
    makeItem('a1', 'text', { segments: textSegs('MERMAID'), parent_guid: 'a', record }),
    makeItem('a2', 'text', { segments: textSegs('graph TD'), parent_guid: 'a', record }),
    blockA,
    quote,
    makeItem('styled', 'block', { style: 'math', record, parent_guid: null }),
    makeItem('b1', 'text', { segments: textSegs('DOT'), parent_guid: 'b', record }),
  );

  const found = await diagrams(record);
  assert.deepEqual(found.map((b) => b.guid), ['a', 'b']);
  assert.ok(blockA._treeLoaded && blockB._treeLoaded, 'trees loaded before reading children');
});

test('diagrams() finds blocks nested under a non-block ancestor', async () => {
  const record = makeRecord();
  const heading = makeItem('h', 'heading', { segments: textSegs('Title'), record });
  const block = mermaidBlock(record, { guid: 'nested', parent_guid: 'h' });
  record.items.push(
    heading,
    makeItem('n-l1', 'text', { segments: textSegs('mermaid'), parent_guid: 'nested', record }),
    block,
  );
  assert.deepEqual((await diagrams(record)).map((b) => b.guid), ['nested']);
});

test('diagrams() keeps blocks whose line 1 names a type, whatever later lines hold', async () => {
  const record = makeRecord();
  for (const [guid, line1] of [['ok', ' mermaid '], ['bad', 'hello'], ['bodyless', 'dot']]) {
    const b = mermaidBlock(record, { guid });
    record.items.push(makeItem(`${guid}-l1`, 'text', { segments: textSegs(line1), parent_guid: guid, record }), b);
  }
  // "bad" is not a type; an empty body is skipped later by the draw command, not here.
  assert.deepEqual((await diagrams(record)).map((b) => b.guid), ['ok', 'bodyless']);
});

test('picture() matches dg-src and prefers the same parent_guid', () => {
  const block = { guid: 'blk1', parent_guid: null };
  const far = { type: 'artifact', props: { 'dg-src': 'blk1' }, parent_guid: 'other' };
  const near = { type: 'artifact', props: { 'dg-src': 'blk1' }, parent_guid: null };
  const other = { type: 'artifact', props: { 'dg-src': 'x' }, parent_guid: null };
  assert.equal(picture([far, other, near], block), near);
  assert.equal(picture([far], block), far);
  assert.equal(picture([other], block), undefined);
});

test('createBlock() inserts a plaintext block at the top with one text child per line', async () => {
  const record = makeRecord();
  record.items.push(makeItem('existing', 'text', { segments: textSegs('old'), record }));
  const block = await createBlock(record, 'mermaid\n\tgraph TD\n  A --> B');
  assert.equal(record.items[0], block);
  assert.deepEqual(record.calls.highlights, [{ guid: block.guid, lang: 'plaintext' }]);
  const children = record.items.filter((i) => i.parent_guid === block.guid);
  assert.deepEqual(children.map((c) => c.segments[0].text), ['mermaid', '  graph TD', '  A --> B']);
});

test('createBlock() throws when a line cannot be created', async () => {
  const record = makeRecord();
  record.failCreateAt = 2; // block ok, first text child fails
  await assert.rejects(createBlock(record, 'mermaid\nx'), /could not/);
});

test('createBlock() leaves no partial block when a line fails', async () => {
  const record = makeRecord();
  record.failCreateAt = 2; // block ok, first text child fails
  await assert.rejects(createBlock(record, 'mermaid\nx'), /could not/);
  assert.equal(record.items.length, 0, 'partial block and its lines removed');
});

test('writeBlock() reuses flat lines with setSegments, appends, and deletes surplus', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  const l1 = makeItem('l1', 'text', { segments: textSegs('mermaid'), parent_guid: block.guid, record });
  const l2 = makeItem('l2', 'text', { segments: textSegs('old body'), parent_guid: block.guid, record });
  const l3 = makeItem('l3', 'text', { segments: textSegs('surplus'), parent_guid: block.guid, record });
  block.children = [l1, l2, l3];
  record.items.push(block, l1, l2, l3);

  await writeBlock(record, block, 'mermaid\nnew one');

  assert.deepEqual(record.calls.setSegments.map((c) => c.segs[0].text), ['mermaid', 'new one']);
  assert.deepEqual(record.calls.deletes, ['l3'], 'surplus line deleted');
  let lines = record.items.filter((i) => i.parent_guid === block.guid);
  assert.deepEqual(lines.map((l) => l.segments[0].text), ['mermaid', 'new one']);

  // A longer text reuses the two existing lines and appends the rest.
  await writeBlock(record, block, 'mermaid\none\ntwo\nthree');
  assert.deepEqual(record.calls.setSegments.slice(2).map((c) => c.segs[0].text), ['mermaid', 'one']);
  lines = record.items.filter((i) => i.parent_guid === block.guid);
  assert.deepEqual(lines.map((l) => l.segments[0].text), ['mermaid', 'one', 'two', 'three']);
});

test('writeBlock() throws when setSegments fails', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  const l1 = makeItem('l1', 'text', { segments: textSegs('mermaid'), parent_guid: block.guid, record });
  block.children = [l1];
  record.items.push(block, l1);
  record.failSetSegments = true;
  await assert.rejects(writeBlock(record, block, 'dot\nx'), /could not update/);
});

test('writeBlock() replaces nested content deepest-first', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  const l1 = makeItem('l1', 'text', { segments: textSegs('mermaid'), parent_guid: block.guid, record });
  const grandchild = makeItem('gc', 'text', { segments: textSegs('nested'), parent_guid: 'l1', record });
  block.children = [l1];
  l1.children = [grandchild];
  record.items.push(block, l1, grandchild);

  await writeBlock(record, block, 'mermaid\nflat now');

  assert.deepEqual(record.calls.deletes.slice(-2), ['gc', 'l1'], 'descendants deleted deepest-first');
  const lines = record.items.filter((i) => i.parent_guid === block.guid);
  assert.deepEqual(lines.map((l) => l.segments[0].text), ['mermaid', 'flat now']);
});

function flatBlock(record, texts) {
  const block = mermaidBlock(record);
  block.children = texts.map((text, i) => makeItem(`l${i}`, 'text', { segments: textSegs(text), parent_guid: block.guid, record }));
  record.items.push(block, ...block.children);
  return block;
}

const lineTexts = (record, block) => record.items
  .filter((i) => i.parent_guid === block.guid)
  .map((l) => l.segments[0].text);

test('writeBlock() restores flat lines when a later setSegments fails', async () => {
  const record = makeRecord();
  const block = flatBlock(record, ['mermaid', 'old']);
  block.children[1].setSegments = async () => false;

  await assert.rejects(writeBlock(record, block, 'dot\nnew'), /could not update/);
  assert.deepEqual(lineTexts(record, block), ['mermaid', 'old']);
});

test('writeBlock() restores flat lines and removes new ones when an append fails', async () => {
  const record = makeRecord();
  const block = flatBlock(record, ['mermaid', 'old']);
  record.failCreateAt = 2; // first appended line ok, second fails

  await assert.rejects(writeBlock(record, block, 'dot\nnew\nthree\nfour'), /could not write/);
  assert.deepEqual(lineTexts(record, block), ['mermaid', 'old']);
});

test('writeBlock() keeps the new lines when a later nested delete fails', async () => {
  const record = makeRecord();
  const block = flatBlock(record, ['mermaid']);
  const [l1] = block.children;
  const grandchild = makeItem('gc', 'text', { segments: textSegs('nested'), parent_guid: l1.guid, record });
  l1.children = [grandchild];
  record.items.push(grandchild);
  l1.delete = async () => false; // the grandchild is already gone when this fails

  await assert.rejects(writeBlock(record, block, 'dot\nnew'), /could not delete/);
  assert.deepEqual(lineTexts(record, block), ['mermaid', 'dot', 'new']);
});

test('writeBlock() rolls back created lines when the first delete fails', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  const l1 = makeItem('l1', 'text', { segments: textSegs('mermaid'), parent_guid: block.guid, record });
  const nested = makeItem('n', 'task', { segments: textSegs('x'), parent_guid: block.guid, record });
  block.children = [l1, nested];
  record.items.push(block, l1, nested);
  nested.delete = async () => false; // the old nested line refuses to delete

  await assert.rejects(writeBlock(record, block, 'mermaid\nnew'), /could not delete/);
  const created = record.items.filter((i) => i.parent_guid === block.guid && i.segments[0]?.text === 'new');
  assert.equal(created.length, 0, 'created line rolled back');
});

test('savePicture() updates an existing artifact and its meta properties', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  const art = makeItem('art1', 'artifact', { props: { 'dg-src': 'blk1', 'dg-hash': 'old' }, parent_guid: null, record });
  record.items.push(block, art);

  const result = await savePicture(record, block, 'mermaid', '<img>', 'newhash');
  assert.equal(result, art);
  assert.deepEqual(record.calls.updates, [{ guid: 'art1', html: '<img>', title: 'mermaid' }]);
  assert.deepEqual(art.props, { 'dg-src': 'blk1', 'dg-hash': 'newhash' });
});

test('savePicture() never leaves a new picture paired with the old hash', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  const art = makeItem('art1', 'artifact', { props: { 'dg-src': 'blk1', 'dg-hash': 'old' }, parent_guid: null, record });
  record.items.push(block, art);

  record.failMeta = true;
  await assert.rejects(savePicture(record, block, 'dot', '<img>', 'h1'), /properties/);
  assert.equal(record.calls.updates.length, 0, 'picture untouched when the hash cannot be cleared');

  record.failMeta = false;
  record.failUpdate = true;
  await assert.rejects(savePicture(record, block, 'dot', '<img>', 'h2'), /update/);
  assert.equal(art.props['dg-hash'], null);
});

test('savePicture() creates a top-level artifact after the block and tags it', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  record.items.push(block);

  const art = await savePicture(record, block, 'dot', '<img>', 'h1');
  assert.equal(art.type, 'artifact');
  assert.deepEqual(art.artifact, { title: 'dot', html: '<img>' });
  assert.equal(record.items.indexOf(art), record.items.indexOf(block) + 1);
  assert.deepEqual(art.props, { 'dg-src': block.guid, 'dg-hash': 'h1' });
});

test('savePicture() passes the parent item for a nested block', async () => {
  const record = makeRecord();
  const wrapper = mermaidBlock(record, { guid: 'wrap' }); // any line item works as parent
  const block = mermaidBlock(record, { guid: 'blkN', parent_guid: 'wrap' });
  record.items.push(wrapper, block);

  const art = await savePicture(record, block, 'dot', '<img>', 'h');
  assert.equal(art.parent_guid, 'wrap');
  assert.equal(record.items.indexOf(art), record.items.indexOf(block) + 1,
    'artifact sits directly after the nested block');

  // A top-level block whose parent_guid names the record still gets a null parentItem.
  const record2 = makeRecord();
  const flat = mermaidBlock(record2, { guid: 'flat' });
  flat.parent_guid = record2.guid;
  record2.items.push(flat);
  const art2 = await savePicture(record2, flat, 'dot', '<img>', 'h');
  assert.equal(art2.parent_guid, null);
});

test('savePicture() deletes a new artifact when setting properties fails', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  record.items.push(block);
  record.failMeta = true;

  await assert.rejects(savePicture(record, block, 'dot', '<img>', 'h'), /properties/);
  assert.ok(record.calls.deletes.length >= 1, 'new artifact deleted after failed setMetaProperties');
});

test('savePicture() deletes a new artifact when tagging it throws, and keeps that error', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  record.items.push(block);
  const createArtifact = record.createArtifact;
  let deletes = 0;
  record.createArtifact = async (...args) => {
    const art = await createArtifact(...args);
    art.setMetaProperties = async () => { throw new Error('tag failed'); };
    art.delete = async () => { deletes += 1; throw new Error('delete failed'); };
    return art;
  };

  await assert.rejects(savePicture(record, block, 'dot', '<img>', 'h'), /tag failed/);
  assert.equal(deletes, 1);
});

test('two concurrent savePicture() calls for one block leave one artifact', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  record.items.push(block);

  await Promise.all([
    savePicture(record, block, 'dot', '<img>', 'h1'),
    savePicture(record, block, 'dot', '<img>', 'h2'),
  ]);
  const artifacts = record.items.filter((i) => i.type === 'artifact' && i.props?.['dg-src'] === block.guid);
  assert.equal(artifacts.length, 1);
});

test('a failed savePicture() does not block the next call for the same block', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  record.items.push(block);
  record.failMeta = true;
  await assert.rejects(savePicture(record, block, 'dot', '<img>', 'h1'), /properties/);

  record.failMeta = false;
  const art = await savePicture(record, block, 'dot', '<img>', 'h2');
  assert.equal(art.props['dg-hash'], 'h2');
});

test('savePicture() throws when updating an existing artifact fails', async () => {
  const record = makeRecord();
  const block = mermaidBlock(record);
  const art = makeItem('art1', 'artifact', { props: { 'dg-src': block.guid }, parent_guid: null, record });
  record.items.push(block, art);
  record.failUpdate = true;

  await assert.rejects(savePicture(record, block, 'dot', '<img>', 'h'), /update/);
});
test('writeBlock() restores flat lines when the first surplus delete fails', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['a', 'b', 'c']);
  record.items.at(-1).delete = async () => false;

  await assert.rejects(writeBlock(record, block, 'x\ny'), /could not delete/);
  assert.deepEqual(record.items.slice(1).map((i) => i.segments[0].text), ['a', 'b', 'c']);
});
