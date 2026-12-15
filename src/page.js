import { TYPES, firstLineText, normalize } from './source.js';

// Returns unstyled code blocks whose line 1 names a Kroki type, in tree order.
export async function diagrams(record, items) {
  items ??= await record.getLineItems(false);
  const childrenByParent = new Map();
  for (const item of items) {
    if (!item.parent_guid || item.parent_guid === record.guid) continue;
    const list = childrenByParent.get(item.parent_guid) ?? [];
    list.push(item);
    childrenByParent.set(item.parent_guid, list);
  }
  const top = items.filter((item) => !item.parent_guid || item.parent_guid === record.guid);

  const found = [];
  const visit = async (item) => {
    if (item.type === 'block' && !item.getBlockStyle()) {
      await item.getTreeContext();
      if (TYPES.includes(firstLineText(item))) found.push(item);
    }
    for (const child of childrenByParent.get(item.guid) ?? []) await visit(child);
  };
  for (const item of top) await visit(item);
  return found;
}

export function picture(items, block) {
  const matches = items.filter(
    (item) => item.type === 'artifact' && item.props?.['dg-src'] === block.guid,
  );
  return matches.find((item) => item.parent_guid === block.parent_guid) ?? matches[0];
}

// Appends one text child per line after prev; each created child goes into created.
async function appendLines(record, block, prev, lines, created) {
  for (const line of lines) {
    const child = await record.createLineItem(block, prev, 'text', [{ type: 'text', text: line }], null);
    if (!child) throw new Error('could not write a block line');
    created.push(child);
    prev = child;
  }
}

export async function createBlock(record, text) {
  const block = await record.createLineItem(null, null, 'block', null, null);
  if (!block) throw new Error('could not create the code block');
  const created = [];
  try {
    await block.setHighlightLanguage('plaintext'); // false only means highlighting is unset
    await appendLines(record, block, null, normalize(text).split('\n'), created);
  } catch (err) {
    for (const child of [...created].reverse()) await child.delete().catch(() => {});
    await block.delete().catch(() => {});
    throw err;
  }
  return block;
}

export async function writeBlock(record, block, text) {
  const lines = normalize(text).split('\n');
  const { descendants } = await block.getTreeContext();
  const children = block.children ?? [];
  // Flat text lines are rewritten in place; nested or non-text content is replaced.
  const flat = children.every((child) => child.type === 'text' && !child.children?.length);
  const reused = flat ? children.slice(0, lines.length) : [];
  const old = flat ? children.slice(lines.length) : descendants;

  // Write everything before deleting anything, so a failed write can be undone.
  const before = [];
  const created = [];
  const undo = async () => {
    for (const [i, segments] of before.entries()) await reused[i].setSegments(segments).catch(() => {});
    for (const child of [...created].reverse()) await child.delete().catch(() => {});
  };
  try {
    for (const [i, child] of reused.entries()) {
      before.push(child.segments);
      const ok = await child.setSegments([{ type: 'text', text: lines[i] }]);
      if (!ok) throw new Error('could not update a block line');
    }
    await appendLines(record, block, children.at(-1) ?? null, lines.slice(reused.length), created);
  } catch (err) {
    await undo();
    throw err;
  }

  // Deepest-first, because Thymer rejects deleting a parent with children.
  let deleted = 0;
  try {
    for (const item of [...old].reverse()) {
      const ok = await item.delete();
      if (!ok) throw new Error('could not delete old block content');
      deleted += 1;
    }
  } catch (err) {
    // Once an old line is gone, the new text is the only whole copy: keep it.
    if (deleted === 0) await undo();
    throw err;
  }
}

// One save per block at a time: a second call waits and then sees the first artifact.
const saves = new Map();

export function savePicture(record, block, type, html, hash) {
  const previous = saves.get(block.guid) ?? Promise.resolve();
  const run = previous.then(() => writePicture(record, block, type, html, hash));
  const tail = run.catch(() => {}); // a failure must not block the next call
  saves.set(block.guid, tail);
  tail.then(() => { if (saves.get(block.guid) === tail) saves.delete(block.guid); });
  return run;
}

async function writePicture(record, block, type, html, hash) {
  const existing = picture(await record.getLineItems(false), block);
  if (existing) {
    const tag = async (value) => {
      const ok = await existing.setMetaProperties({ 'dg-src': block.guid, 'dg-hash': value });
      if (!ok) throw new Error('could not set artifact properties');
    };
    await tag(null); // any failure below leaves the picture marked outdated
    const updated = await existing.updateArtifact({ html, title: type });
    if (!updated) throw new Error('could not update the artifact');
    await tag(hash);
    return existing;
  }
  const parent = block.parent_guid && block.parent_guid !== record.guid
    ? await block.getParent()
    : null;
  const created = await record.createArtifact(parent === record ? null : parent, block, { title: type, html });
  if (!created) throw new Error('could not create the artifact');
  try {
    const ok = await created.setMetaProperties({ 'dg-src': block.guid, 'dg-hash': hash });
    if (!ok) throw new Error('could not set artifact properties');
  } catch (err) {
    await created.delete().catch(() => {}); // untagged, it would never be found again
    throw err;
  }
  return created;
}