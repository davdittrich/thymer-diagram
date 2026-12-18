import { TYPES, firstLineText, linesFromBlock, hash } from './source.js';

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

// The one place that knows how an artifact stores its diagram: dg-code (source) and dg-hash (source hash of the drawn picture).
export const codeOf = (item) => item?.props?.['dg-code'];
export const hashOf = (item) => item?.props?.['dg-hash'];
const isCode = (item) => item.type === 'artifact' && typeof codeOf(item) === 'string';

// Artifacts that hold their own diagram source, in page order.
export const diagramArtifacts = (items) => items.filter(isCode);

// Deletes the descendants deepest-first (Thymer rejects deleting a parent with
// children), then the block. An artifact inside is never deleted: it may be a diagram.
export async function removeBlock(block) {
  const { descendants } = await block.getTreeContext();
  const kept = descendants.find((item) => item.type === 'artifact');
  if (kept) throw new Error(`block holds an artifact (${kept.guid}); nothing deleted`);
  for (const item of [...descendants].reverse().concat(block)) {
    if (!(await item.delete())) throw new Error('could not delete block content');
  }
}

// One write sequence per artifact at a time (block guid only until the artifact exists).
const queues = new Map();

function enqueue(key, job) {
  const run = (queues.get(key) ?? Promise.resolve()).then(job);
  const tail = run.catch(() => {}); // a failure must not block the next call
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return run;
}

async function setProps(item, props) {
  if (!(await item.setMetaProperties(props))) throw new Error('could not set artifact properties');
}

// A new artifact without its tags would never be found again: delete it on failure.
async function createTagged(record, parent, after, content, props) {
  const created = await record.createArtifact(parent, after, content);
  if (!created) throw new Error('could not create the artifact');
  try {
    await setProps(created, props);
  } catch (err) {
    await created.delete().catch(() => {});
    throw err;
  }
  return created;
}

// Parent and previous sibling for a new line that follows `line`. An artifact cannot be a parent, so it is always a sibling.
async function placeAfter(record, line) {
  const parent = line.parent_guid && line.parent_guid !== record.guid ? await line.getParent() : null;
  return [parent === record ? null : parent, line];
}

// Where the diagram of a removed command line goes, read from the page items: null when the line is gone.
// keep: the line has children and Thymer refuses to delete a parent, so the caller clears it and it stays.
// anchor: { afterGuid } after that line or its previous sibling, else { parentGuid } first under the parent (null = top of page).
export function commandLineSlot(record, items, guid) {
  const item = items.find((candidate) => candidate.guid === guid);
  if (!item) return null;
  if (items.some((candidate) => candidate.parent_guid === guid)) return { item, keep: true, anchor: { afterGuid: guid } };
  const isTop = (candidate) => !candidate.parent_guid || candidate.parent_guid === record.guid;
  const top = isTop(item);
  const siblings = items.filter((candidate) => (top ? isTop(candidate) : candidate.parent_guid === item.parent_guid));
  const previous = siblings[siblings.findIndex((candidate) => candidate.guid === guid) - 1];
  return { item, keep: false, anchor: previous ? { afterGuid: previous.guid } : { parentGuid: top ? null : item.parent_guid } };
}

// Writes props with a null hash, replaces the picture, then sets the hash: a failure in between leaves the picture marked outdated.
async function updatePicture(artifact, type, html, props, sourceHash) {
  await setProps(artifact, { ...props, 'dg-hash': null });
  if (!(await artifact.updateArtifact({ html, title: type }))) throw new Error('could not update the artifact');
  await setProps(artifact, { 'dg-hash': sourceHash });
}

// Saves a v2 artifact: code first with a null hash, so any later failure leaves the
// user's code stored and the picture marked outdated. expect (a string) turns a
// changed live dg-code into an error with err.conflict = true. A new diagram goes after the
// line anchor.afterGuid names; else first under the line anchor.parentGuid names; else at the top of the page.
export function saveDiagram(record, artifact, type, html, code, hash, { expect, anchor: { afterGuid, parentGuid } = {} } = {}) {
  const save = async () => {
    if (!artifact) {
      const items = afterGuid || parentGuid ? await record.getLineItems(false) : [];
      const line = afterGuid && items.find((item) => item.guid === afterGuid);
      const owner = parentGuid && items.find((item) => item.guid === parentGuid);
      const [parent, after] = line ? await placeAfter(record, line) : [owner || null, null];
      return createTagged(record, parent, after, { title: type, html }, { 'dg-code': code, 'dg-hash': hash });
    }
    if (typeof expect === 'string') {
      const live = (await record.getLineItems(false)).find((item) => item.guid === artifact.guid);
      if (codeOf(live) !== expect) {
        throw Object.assign(new Error('diagram changed while drawing'), { conflict: true });
      }
    }
    await updatePicture(artifact, type, html, { 'dg-code': code }, hash);
    return artifact;
  };
  return artifact ? enqueue(artifact.guid, save) : save();
}

// Turns a typed block (or a 0.1.0 pair) into an artifact that holds the code, then removes the block.
// html null keeps the existing picture. An artifact that already holds dg-code only gets the block removed.
export function adopt(record, block, existing, type, html, code, sourceHash) {
  const liveBlock = async () => {
    const live = (await record.getLineItems(false)).find((item) => item.guid === block.guid);
    if (live) await live.getTreeContext();
    return live;
  };
  const unchanged = async (live) => {
    const { text } = linesFromBlock(live);
    return text !== null && (await hash(text)) === sourceHash;
  };
  const run = async () => {
    const live = await liveBlock();
    if (!live) return existing;
    if (isCode(existing ?? {})) {
      // Resume: remove the block only while it still holds what the artifact stored.
      // Newer text (or a half deleted block) stays, and the artifact stops naming it.
      const { text } = linesFromBlock(live);
      if (text !== null && (await hash(text)) === (await hash(codeOf(existing)))) {
        await removeBlock(live);
        await setProps(existing, { 'dg-src': null }).catch(() => {}); // best effort, as after a fresh conversion
      } else {
        await setProps(existing, { 'dg-src': null });
      }
      return existing;
    }
    if (!(await unchanged(live))) throw new Error('block changed while drawing');
    const tags = { 'dg-code': code, 'dg-hash': sourceHash, 'dg-src': block.guid };
    let artifact = existing;
    if (existing && html) {
      await updatePicture(existing, type, html, tags, sourceHash);
    } else if (existing) {
      await setProps(existing, tags);
    } else {
      const [parent, after] = await placeAfter(record, block);
      artifact = await createTagged(record, parent, after, { title: type, html }, tags);
    }
    const again = await liveBlock(); // the user may have typed while the artifact was written
    if (again && !(await unchanged(again))) throw new Error('block changed while drawing');
    if (again) await removeBlock(again);
    await setProps(artifact, { 'dg-src': null }).catch(() => {}); // best effort: a stale dg-src is harmless
    return artifact;
  };
  return enqueue(existing?.guid ?? block.guid, run);
}
