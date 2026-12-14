import { TYPES, firstLineText, normalize } from './source.js';

// Returns unstyled code blocks whose line 1 names a Kroki type, in tree order.
export async function diagrams(record) {
  const items = await record.getLineItems(false);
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

export async function createBlock(record, text) {
  const block = await record.createLineItem(null, null, 'block', null, null);
  if (!block) throw new Error('could not create the code block');
  await block.setHighlightLanguage('plaintext'); // false only means highlighting is unset
  let prev = null;
  for (const line of normalize(text).split('\n')) {
    const child = await record.createLineItem(block, prev, 'text', [{ type: 'text', text: line }], null);
    if (!child) throw new Error('could not write a block line');
    prev = child;
  }
  return block;
}

export async function writeBlock(record, block, text) {
  const lines = normalize(text).split('\n');
  const { descendants } = await block.getTreeContext();
  const children = block.children ?? [];
  const reuseFlat = children.every((child) => !child.children?.length)
    && children.every((child) => child.type === 'text');

  if (reuseFlat) {
    for (let i = 0; i < Math.min(children.length, lines.length); i += 1) {
      const ok = await children[i].setSegments([{ type: 'text', text: lines[i] }]);
      if (!ok) throw new Error('could not update a block line');
    }
    let prev = children.at(-1) ?? null;
    for (const line of lines.slice(children.length)) {
      const child = await record.createLineItem(block, prev, 'text', [{ type: 'text', text: line }], null);
      if (!child) throw new Error('could not write a block line');
      prev = child;
    }
    for (const surplus of children.slice(lines.length).reverse()) {
      const ok = await surplus.delete();
      if (!ok) throw new Error('could not delete an old block line');
    }
    return;
  }

  // Nested or non-text content: add the new lines first, then delete the old
  // subtree deepest-first, because Thymer rejects deleting a parent with children.
  const created = [];
  try {
    let prev = children.at(-1) ?? null;
    for (const line of lines) {
      const child = await record.createLineItem(block, prev, 'text', [{ type: 'text', text: line }], null);
      if (!child) throw new Error('could not write a block line');
      created.push(child);
      prev = child;
    }
    for (const old of [...descendants].reverse()) {
      const ok = await old.delete();
      if (!ok) throw new Error('could not delete old block content');
    }
  } catch (err) {
    for (const child of created.reverse()) await child.delete().catch(() => {});
    throw err;
  }
}

export async function savePicture(record, block, type, html, hash) {
  const existing = picture(await record.getLineItems(false), block);
  if (existing) {
    const updated = await existing.updateArtifact({ html, title: type });
    if (!updated) throw new Error('could not update the artifact');
    const ok = await existing.setMetaProperties({ 'dg-src': block.guid, 'dg-hash': hash });
    if (!ok) throw new Error('could not set artifact properties');
    return existing;
  }
  const parent = block.parent_guid && block.parent_guid !== record.guid
    ? await block.getParent()
    : null;
  const created = await record.createArtifact(parent === record ? null : parent, block, { title: type, html });
  if (!created) throw new Error('could not create the artifact');
  const ok = await created.setMetaProperties({ 'dg-src': block.guid, 'dg-hash': hash });
  if (!ok) {
    await created.delete();
    throw new Error('could not set artifact properties');
  }
  return created;
}