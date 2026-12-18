import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagrams, picture, diagramArtifacts, removeBlock, saveDiagram, adopt, commandLineSlot } from '../src/page.js';
import { hash } from '../src/source.js';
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

test('diagramArtifacts() keeps artifacts with a string dg-code, in page order', () => {
  const art = (guid, props, type = 'artifact') => ({ guid, type, props });
  const items = [
    art('a', { 'dg-code': 'x' }),
    art('legacy', { 'dg-src': 'b', 'dg-hash': 'h' }),
    art('empty', { 'dg-code': '' }),
    art('nullcode', { 'dg-code': null }),
    art('text', { 'dg-code': 'x' }, 'text'),
    art('bare', null),
    art('z', { 'dg-code': 'y' }),
  ];
  assert.deepEqual(diagramArtifacts(items).map((i) => i.guid), ['a', 'empty', 'z']);
});

test('removeBlock() deletes descendants deepest-first, then the block', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'a', 'b']);
  record.items.push(makeItem('deep', 'text', { segments: textSegs('c'), parent_guid: `${block.guid}-l1`, record }));

  await removeBlock(block);
  assert.deepEqual(record.calls.deletes, ['blk1-l2', 'deep', 'blk1-l1', 'blk1-l0', block.guid]);
  assert.equal(record.items.length, 0);
});

test('removeBlock() throws when a delete returns false and stops there', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'a']);
  record.failDeleteAt = 2;

  await assert.rejects(removeBlock(block), /could not delete/);
  assert.deepEqual(record.calls.deletes, ['blk1-l1', 'blk1-l0']);
  assert.ok(record.items.includes(block), 'the block stays');
});

test('removeBlock() refuses a block with an artifact descendant and deletes nothing', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['mermaid', 'a']);
  record.items.push(makeItem('artKid', 'artifact', { props: { 'dg-code': 'x' }, parent_guid: block.guid, record }));

  await assert.rejects(removeBlock(block), /artKid/);
  assert.deepEqual(record.calls.deletes, []);
  assert.equal(record.items.length, 4);
});

function v2(record, { guid = 'art1', code = 'old', hashValue = 'oldhash', extra = {} } = {}) {
  const art = makeItem(guid, 'artifact', { props: { 'dg-code': code, 'dg-hash': hashValue, ...extra }, parent_guid: null, record });
  record.items.push(art);
  return art;
}

test('saveDiagram() writes code with a null hash, then the picture, then the hash', async () => {
  const record = makeRecord();
  const art = v2(record);

  const result = await saveDiagram(record, art, 'dot', '<img>', 'new code', 'newhash');
  assert.equal(result, art);
  assert.deepEqual(record.calls.metas.map((m) => m.props), [
    { 'dg-code': 'new code', 'dg-hash': null },
    { 'dg-hash': 'newhash' },
  ]);
  assert.deepEqual(record.calls.updates, [{ guid: 'art1', html: '<img>', title: 'dot' }]);
  assert.deepEqual(art.props, { 'dg-code': 'new code', 'dg-hash': 'newhash' });
  assert.deepEqual(art.artifact, { html: '<img>', title: 'dot' });
});

test('saveDiagram() failures leave the new code with a null hash, never the old code', async () => {
  const record = makeRecord();
  const art = v2(record);
  record.failMetaAt = 1;
  await assert.rejects(saveDiagram(record, art, 'dot', '<img>', 'c1', 'h1'), /properties/);
  assert.equal(record.calls.updates.length, 0, 'picture untouched when the first write fails');
  assert.equal(art.props['dg-code'], 'old');

  record.failMetaAt = 0;
  record.failUpdate = true;
  await assert.rejects(saveDiagram(record, art, 'dot', '<img>', 'c2', 'h2'), /update/);
  assert.deepEqual(art.props, { 'dg-code': 'c2', 'dg-hash': null }, 'the picture stays marked outdated');

  record.failUpdate = false;
  record.failMetaAt = record.calls.metas.length + 2; // the final hash write
  await assert.rejects(saveDiagram(record, art, 'dot', '<img>', 'c3', 'h3'), /properties/);
  assert.deepEqual(art.props, { 'dg-code': 'c3', 'dg-hash': null });
  assert.equal(art.props['dg-hash'], null);
});

test('saveDiagram() expect: a live dg-code that differs is a conflict and writes nothing', async () => {
  const record = makeRecord();
  const art = v2(record, { code: 'typed elsewhere' });
  const stale = (await record.getLineItems(false)).find((i) => i.guid === 'art1');

  await assert.rejects(
    saveDiagram(record, stale, 'dot', '<img>', 'mine', 'h', { expect: 'what I opened' }),
    (err) => err.conflict === true,
  );
  assert.deepEqual(record.calls.metas, []);
  assert.deepEqual(record.calls.updates, []);

  const ok = await saveDiagram(record, stale, 'dot', '<img>', 'mine', 'h', { expect: 'typed elsewhere' });
  assert.equal(ok, stale);
  assert.equal(art.props['dg-code'], 'mine');
});

test('saveDiagram() expect reads the live item, not the snapshot it was given', async () => {
  const record = makeRecord();
  const art = v2(record, { code: 'A' });
  const stale = (await record.getLineItems(false)).find((i) => i.guid === 'art1');
  await art.setMetaProperties({ 'dg-code': 'B' });
  assert.equal(stale.props['dg-code'], 'A', 'the snapshot is stale');

  await assert.rejects(
    saveDiagram(record, stale, 'dot', '<img>', 'C', 'h', { expect: 'A' }),
    (err) => err.conflict === true,
  );
});

test('saveDiagram() expect: a missing artifact conflicts', async () => {
  const record = makeRecord();
  const art = v2(record);
  record.items.length = 0;
  await assert.rejects(
    saveDiagram(record, art, 'dot', '<img>', 'c', 'h', { expect: 'old' }),
    (err) => err.conflict === true,
  );
});

test('saveDiagram() without expect does not check the live code', async () => {
  const record = makeRecord();
  const art = v2(record, { code: 'anything' });
  await saveDiagram(record, art, 'dot', '<img>', 'c', 'h');
  assert.equal(art.props['dg-code'], 'c');
});

test('saveDiagram() creates a top-level artifact and sets code and hash', async () => {
  const record = makeRecord();
  const art = await saveDiagram(record, null, 'dot', '<img>', 'dot\na->b', 'h1');
  assert.equal(art.type, 'artifact');
  assert.equal(art.parent_guid, null);
  assert.deepEqual(art.artifact, { title: 'dot', html: '<img>' });
  assert.deepEqual(art.props, { 'dg-code': 'dot\na->b', 'dg-hash': 'h1' });
  assert.deepEqual(record.calls.creates.map((c) => [c.parent, c.after]), [[null, null]]);
});

test('saveDiagram() afterGuid puts a new artifact after that line, under its parent', async () => {
  const record = makeRecord();
  const first = makeItem('l1', 'text', { segments: textSegs('first'), record });
  const wrap = makeItem('wrap', 'text', { segments: textSegs('list'), record });
  const nested = makeItem('n1', 'text', { segments: textSegs('item'), parent_guid: 'wrap', record });
  record.items.push(first, wrap, nested, makeItem('last', 'text', { segments: textSegs('end'), record }));

  const flat = await saveDiagram(record, null, 'dot', '<img>', 'dot\na->b', 'h1', { anchor: { afterGuid: 'l1' } });
  assert.equal(flat.parent_guid, null);
  assert.ok(sitsAfter(record, flat, first));

  const inner = await saveDiagram(record, null, 'dot', '<img>', 'dot\nb->c', 'h2', { anchor: { afterGuid: 'n1' } });
  assert.equal(inner.parent_guid, 'wrap');
  assert.ok(sitsAfter(record, inner, nested));
});

test('saveDiagram() afterGuid that is not on the page falls back to the top', async () => {
  const record = makeRecord();
  record.items.push(makeItem('l1', 'text', { segments: textSegs('first'), record }));
  const art = await saveDiagram(record, null, 'dot', '<img>', 'dot\na->b', 'h1', { anchor: { afterGuid: 'gone' } });
  assert.equal(art.parent_guid, null);
  assert.deepEqual(record.calls.creates.map((c) => [c.parent, c.after]), [[null, null]]);
});

test('commandLineSlot() gives the slot of a command line from the page items', () => {
  const record = makeRecord();
  const at = (guid, parent_guid = null) => makeItem(guid, 'text', { segments: textSegs(guid), parent_guid, record });
  const top = at('top');
  const cmdTop = at('cmd-top');
  const first = at('first');
  const P = at('P');
  const firstKid = at('cmd-first', 'P');
  const laterKid = at('cmd-later', 'P');
  const inRec = at('in-rec', 'rec1'); // a parent_guid equal to the record is the top level
  const parent = at('cmd-parent');
  const kid = at('kid', 'cmd-parent');
  const items = [first, cmdTop, P, firstKid, at('mid', 'P'), laterKid, inRec, parent, kid, top];

  const slot = (guid) => commandLineSlot(record, items, guid);
  assert.deepEqual(slot('first').anchor, { parentGuid: null }, 'first on the page: top');
  assert.equal(slot('first').keep, false);
  assert.equal(slot('first').item, first);
  assert.deepEqual(slot('cmd-top').anchor, { afterGuid: 'first' }, 'after the previous top-level line');
  assert.deepEqual(slot('cmd-first').anchor, { parentGuid: 'P' }, 'first child: first under its parent');
  assert.deepEqual(slot('cmd-later').anchor, { afterGuid: 'mid' }, 'later child: after the previous sibling');
  assert.deepEqual(slot('in-rec').anchor, { afterGuid: 'P' }, 'a top-level line with parent_guid = record');
  assert.equal(slot('cmd-parent').keep, true, 'a line with children is cleared, not deleted');
  assert.deepEqual(slot('cmd-parent').anchor, { afterGuid: 'cmd-parent' });
  assert.equal(slot('gone'), null);
});

test('saveDiagram() deletes a new artifact when setting properties fails or throws', async () => {
  const record = makeRecord();
  record.failMeta = true;
  await assert.rejects(saveDiagram(record, null, 'dot', '<img>', 'c', 'h'), /properties/);
  assert.equal(record.items.length, 0, 'nothing left behind');

  const record2 = makeRecord();
  const createArtifact = record2.createArtifact;
  let deletes = 0;
  record2.createArtifact = async (...args) => {
    const art = await createArtifact(...args);
    art.setMetaProperties = async () => { throw new Error('tag failed'); };
    art.delete = async () => { deletes += 1; throw new Error('delete failed'); };
    return art;
  };
  await assert.rejects(saveDiagram(record2, null, 'dot', '<img>', 'c', 'h'), /tag failed/);
  assert.equal(deletes, 1);
});

test('saveDiagram() fails when the artifact cannot be created', async () => {
  const record = makeRecord();
  record.failCreateAt = 1;
  await assert.rejects(saveDiagram(record, null, 'dot', '<img>', 'c', 'h'), /could not create/);
});

test('saves for one artifact run one after the other, and a failure does not block the next', async () => {
  const record = makeRecord();
  const art = v2(record, { code: 'A' });
  const first = saveDiagram(record, art, 'dot', '<1>', 'B', 'h1', { expect: 'A' });
  const second = saveDiagram(record, art, 'dot', '<2>', 'C', 'h2', { expect: 'A' }); // sees B: conflict
  const third = saveDiagram(record, art, 'dot', '<3>', 'D', 'h3', { expect: 'B' });
  await first;
  await assert.rejects(second, (err) => err.conflict === true);
  await third;
  assert.equal(art.props['dg-code'], 'D');
  assert.deepEqual(record.calls.updates.map((u) => u.html), ['<1>', '<3>']);
});

const blockHash = (lines) => hash(lines.join('\n'));
const sitsAfter = (record, a, b) => record.items.indexOf(a) === record.items.indexOf(b) + 1;

test('adopt() creates the artifact beside the block, holds code before any delete, then removes the block', async () => {
  const record = makeRecord();
  const lines = ['mermaid', 'graph TD'];
  const block = makeBlock(record, lines);
  const seen = [];
  const firstLine = record.items.find((i) => i.guid === 'blk1-l1');
  const del = firstLine.delete;
  firstLine.delete = async () => {
    const art = record.items.find((i) => i.type === 'artifact');
    seen.push({ ...art.props });
    return del();
  };

  const art = await adopt(record, block, null, 'mermaid', '<img>', lines.join('\n'), await blockHash(lines));
  assert.equal(art.type, 'artifact');
  assert.deepEqual(seen, [{ 'dg-code': 'mermaid\ngraph TD', 'dg-hash': await blockHash(lines), 'dg-src': 'blk1' }]);
  assert.deepEqual(art.artifact, { title: 'mermaid', html: '<img>' });
  assert.deepEqual(record.items, [art], 'only the artifact is left');
});

test('adopt() puts the artifact after a nested block, and at top level for a record parent', async () => {
  const record = makeRecord();
  const wrapper = mermaidBlock(record, { guid: 'wrap' });
  record.items.push(wrapper);
  const block = makeBlock(record, ['dot', 'a->b'], { guid: 'nb', parent_guid: 'wrap' });
  const art = await adopt(record, block, null, 'dot', '<img>', 'dot\na->b', await hash('dot\na->b'));
  assert.equal(art.parent_guid, 'wrap');
  assert.ok(sitsAfter(record, art, wrapper));

  const record2 = makeRecord();
  const flat = makeBlock(record2, ['dot', 'a->b'], { guid: 'flat' });
  flat.parent_guid = record2.guid;
  const art2 = await adopt(record2, flat, null, 'dot', '<img>', 'dot\na->b', await hash('dot\na->b'));
  assert.equal(art2.parent_guid, null);
});

test('adopt() deletes nothing when the artifact cannot be written, and removes a new one', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  record.failMeta = true;

  await assert.rejects(adopt(record, block, null, 'dot', '<img>', 'dot\na->b', await hash('dot\na->b')), /properties/);
  assert.ok(record.items.includes(block));
  assert.equal(record.items.filter((i) => i.type === 'artifact').length, 0);
  assert.equal(record.calls.deletes.length, 1, 'only the new artifact was deleted');
});

test('adopt() converts a legacy picture in place: new picture, code and hash before the block goes', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  const legacy = makeItem('old', 'artifact', { props: { 'dg-src': 'blk1', 'dg-hash': 'stale' }, parent_guid: null, record });
  record.items.push(legacy);
  const h = await hash('dot\na->b');

  const art = await adopt(record, block, legacy, 'dot', '<new>', 'dot\na->b', h);
  assert.equal(art, legacy);
  assert.deepEqual(legacy.props, { 'dg-hash': h, 'dg-code': 'dot\na->b', 'dg-src': null }, 'dg-src is cleared after the block goes');
  assert.deepEqual(legacy.artifact, { html: '<new>', title: 'dot' });
  assert.equal(record.calls.creates, undefined, 'no second artifact');
  assert.deepEqual(record.items, [legacy]);
});

test('adopt() keeps the matching legacy picture when there is no new html', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  const h = await hash('dot\na->b');
  const legacy = makeItem('old', 'artifact', { props: { 'dg-src': 'blk1', 'dg-hash': h }, parent_guid: null, record });
  record.items.push(legacy);

  await adopt(record, block, legacy, 'dot', null, 'dot\na->b', h);
  assert.deepEqual(record.calls.updates, [], 'picture untouched');
  assert.deepEqual(legacy.props, { 'dg-hash': h, 'dg-code': 'dot\na->b', 'dg-src': null });
  assert.deepEqual(record.items, [legacy]);
});

test('adopt() on a block that is already gone writes and deletes nothing', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  record.items.length = 0;

  await adopt(record, block, null, 'dot', '<img>', 'dot\na->b', await hash('dot\na->b'));
  assert.equal(record.calls.creates, undefined);
  assert.deepEqual(record.calls.deletes, []);
});

test('adopt() refuses a block that changed since the render and keeps block and artifact count', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  const rendered = await hash('dot\na->b');
  record.items.find((i) => i.guid === 'blk1-l1').segments = textSegs('a->c');

  await assert.rejects(adopt(record, block, null, 'dot', '<img>', 'dot\na->b', rendered), /block changed while drawing/);
  assert.deepEqual(record.calls.deletes, []);
  assert.ok(record.items.includes(block));
  assert.equal(record.items.filter((i) => i.type === 'artifact').length, 0, 'nothing created for a stale render');
});

test('adopt() re-checks the block after the artifact is written and then deletes nothing', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  const rendered = await hash('dot\na->b');
  const createArtifact = record.createArtifact;
  record.createArtifact = async (...args) => {
    const art = await createArtifact(...args);
    record.items.find((i) => i.guid === 'blk1-l1').segments = textSegs('typed meanwhile');
    return art;
  };

  await assert.rejects(adopt(record, block, null, 'dot', '<img>', 'dot\na->b', rendered), /block changed while drawing/);
  assert.deepEqual(record.calls.deletes, []);
  assert.equal(record.items.filter((i) => i.guid.startsWith('blk1')).length, 3, 'block and lines stay');
});

test('adopt() treats an unreadable block as changed', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  record.items.find((i) => i.guid === 'blk1-l1').segments = [{ type: 'mention', text: 'u' }];
  await assert.rejects(adopt(record, block, null, 'dot', '<img>', 'dot\na->b', await hash('dot\na->b')), /block changed while drawing/);
});

test('adopt() resumes: a block that still holds the stored code is removed and dg-src is cleared, with no render', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'the real code']);
  const art = v2(record, { code: 'dot\nthe real code', extra: { 'dg-src': 'blk1' } });

  // The new-render arguments differ on purpose: resume compares the block with the stored code only.
  const result = await adopt(record, block, art, 'dot', '<img>', 'dot\nsomething else', 'otherhash');
  assert.equal(result, art);
  assert.deepEqual(record.calls.metas.map((m) => m.props), [{ 'dg-src': null }]);
  assert.deepEqual(record.calls.updates, []);
  assert.deepEqual(record.items, [art]);
  assert.equal(art.props['dg-code'], 'dot\nthe real code');
  assert.equal(art.props['dg-src'], null);
});

test('adopt() resumes: a block edited since keeps its text and the artifact stops naming it', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'typed after the interruption']);
  const art = v2(record, { code: 'dot\nthe real code', extra: { 'dg-src': 'blk1' } });

  const result = await adopt(record, block, art, 'dot', '<img>', 'dot\nsomething else', 'otherhash');
  assert.equal(result, art);
  assert.deepEqual(record.calls.deletes, [], 'nothing deleted');
  assert.deepEqual(record.items.map((i) => i.guid), ['blk1', 'blk1-l0', 'blk1-l1', 'art1'], 'block and lines stay');
  assert.deepEqual(record.calls.metas, [{ guid: 'art1', props: { 'dg-src': null } }]);
  assert.deepEqual(record.calls.updates, []);
  assert.deepEqual(art.props, { 'dg-code': 'dot\nthe real code', 'dg-hash': 'oldhash', 'dg-src': null });
});

test('adopt() resumes: a block with an unreadable line counts as edited and stays', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'the real code']);
  record.items.find((i) => i.guid === 'blk1-l1').segments = [{ type: 'mention', text: 'u' }];
  const art = v2(record, { code: 'dot\nthe real code', extra: { 'dg-src': 'blk1' } });

  await adopt(record, block, art, 'dot', null, 'c', 'h');
  assert.deepEqual(record.calls.deletes, []);
  assert.equal(art.props['dg-src'], null);
});

test('adopt() leaves no dg-src behind after a conversion, for a new and for a 0.1.0 picture', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  const h = await hash('dot\na->b');
  const art = await adopt(record, block, null, 'dot', '<img>', 'dot\na->b', h);
  assert.deepEqual(art.props, { 'dg-code': 'dot\na->b', 'dg-hash': h, 'dg-src': null });
  assert.deepEqual(record.calls.metas.at(-1), { guid: art.guid, props: { 'dg-src': null } }, 'cleared after the block went');

  const record2 = makeRecord();
  const block2 = makeBlock(record2, ['dot', 'a->b']);
  const legacy = makeItem('old', 'artifact', { props: { 'dg-src': 'blk1', 'dg-hash': h }, parent_guid: null, record: record2 });
  record2.items.push(legacy);
  await adopt(record2, block2, legacy, 'dot', null, 'dot\na->b', h);
  assert.equal(legacy.props['dg-src'], null);
});

test('adopt() keeps dg-src while the block is still there', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  record.failDelete = true;
  await assert.rejects(adopt(record, block, null, 'dot', '<img>', 'dot\na->b', await hash('dot\na->b')), /could not delete/);
  const art = record.items.find((i) => i.type === 'artifact');
  assert.equal(art.props['dg-src'], 'blk1', 'the artifact still names the block that was not removed');
  assert.ok(record.items.includes(block));
});

test('adopt() succeeds when the best-effort dg-src clear fails', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  record.failMetaAt = 2; // the clear: the first write is the tagging of the new artifact
  const art = await adopt(record, block, null, 'dot', '<img>', 'dot\na->b', await hash('dot\na->b'));
  assert.deepEqual(record.items, [art], 'the block is gone');
  assert.equal(art.props['dg-src'], 'blk1', 'a stale dg-src is harmless');
});

test('adopt() resume on a gone block does nothing', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'x']);
  const art = v2(record, { extra: { 'dg-src': 'blk1' } });
  record.items.splice(0, 2);
  await adopt(record, block, art, 'dot', null, 'c', 'h');
  assert.deepEqual(record.calls.deletes, []);
});

test('adopt() keeps the artifact and reports when the block cannot be removed', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  record.failDelete = true;
  await assert.rejects(adopt(record, block, null, 'dot', '<img>', 'dot\na->b', await hash('dot\na->b')), /could not delete/);
  const art = record.items.find((i) => i.type === 'artifact');
  assert.equal(art.props['dg-code'], 'dot\na->b');
});

test('adopt() keeps an artifact that sits inside the block', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  record.items.push(makeItem('kid', 'artifact', { props: { 'dg-code': 'k' }, parent_guid: 'blk1-l0', record }));
  // linesFromBlock sees a non-text item, so the block counts as changed (removeBlock's own refusal has its test).
  await assert.rejects(adopt(record, block, null, 'dot', '<img>', 'dot\na->b', await hash('dot\na->b')));
  assert.ok(record.items.some((i) => i.guid === 'kid'));
});

test('two adopt() calls for one block leave one artifact', async () => {
  const record = makeRecord();
  const block = makeBlock(record, ['dot', 'a->b']);
  const h = await hash('dot\na->b');
  await Promise.all([
    adopt(record, block, null, 'dot', '<img>', 'dot\na->b', h),
    adopt(record, block, null, 'dot', '<img>', 'dot\na->b', h),
  ]);
  assert.equal(record.items.filter((i) => i.type === 'artifact').length, 1);
  assert.equal(record.items.length, 1);
});

test('saveDiagram() parentGuid puts a new artifact first under that parent', async () => {
  const record = makeRecord();
  const wrap = makeItem('wrap', 'text', { segments: textSegs('list'), record });
  const nested = makeItem('n1', 'text', { segments: textSegs('item'), parent_guid: 'wrap', record });
  record.items.push(wrap, nested);
  const art = await saveDiagram(record, null, 'dot', '<img>', 'dot\na->b', 'h1', { anchor: { parentGuid: 'wrap' } });
  assert.equal(art.parent_guid, 'wrap');
  assert.deepEqual(record.calls.creates.map((c) => [c.parent, c.after]), [['wrap', null]]);
  assert.ok(sitsAfter(record, art, wrap));
});

test('saveDiagram() afterGuid on the page wins over parentGuid', async () => {
  const record = makeRecord();
  const wrap = makeItem('wrap', 'text', { segments: textSegs('list'), record });
  const first = makeItem('l1', 'text', { segments: textSegs('first'), record });
  record.items.push(wrap, first);
  const art = await saveDiagram(record, null, 'dot', '<img>', 'dot\na->b', 'h1', { anchor: { afterGuid: 'l1', parentGuid: 'wrap' } });
  assert.equal(art.parent_guid, null);
  assert.ok(sitsAfter(record, art, first));
});

test('saveDiagram() parentGuid is used when afterGuid is gone, and the top when both are gone', async () => {
  const record = makeRecord();
  const wrap = makeItem('wrap', 'text', { segments: textSegs('list'), record });
  record.items.push(wrap);
  const under = await saveDiagram(record, null, 'dot', '<img>', 'dot\na->b', 'h1', { anchor: { afterGuid: 'gone', parentGuid: 'wrap' } });
  assert.equal(under.parent_guid, 'wrap');
  const top = await saveDiagram(record, null, 'dot', '<img>', 'dot\nb->c', 'h2', { anchor: { afterGuid: 'gone', parentGuid: 'gone too' } });
  assert.equal(top.parent_guid, null);
  assert.equal(record.items[0], top);
});
