// Shared fakes for Thymer records and line items (node:test unit tests only).

let nextGuid = 1;

export function resetGuids() { nextGuid = 1; }

// Fake record: items array is document order; children populate only via getTreeContext.
export function makeRecord(items = []) {
  const calls = { setSegments: [], deletes: [], highlights: [], metas: [], updates: [] };
  const record = {
    guid: 'rec1',
    failCreateAt: Infinity,
    failSetSegments: false,
    failMeta: false,
    failUpdate: false,
    calls,
    items,
    async getLineItems() { return [...items]; },
    async createLineItem(parentItem, afterItem, type, segments, props) {
      if (calls.creates === undefined) calls.creates = [];
      calls.creates.push({ parent: parentItem?.guid ?? null, after: afterItem?.guid ?? null, type, segments });
      if (calls.creates.length >= record.failCreateAt) return null;
      const item = makeItem(`g${nextGuid++}`, type, {
        segments: segments ?? [], props: props ?? null, parent_guid: parentItem?.guid ?? null, record,
      });
      insert(items, parentItem, afterItem, item);
      if (parentItem) (parentItem.children ??= []).push(item); // only when loaded; ordering fixed by tests
      return item;
    },
    async createArtifact(parentItem, afterItem, content) {
      const item = await record.createLineItem(parentItem, afterItem, 'artifact', null, null);
      if (item) {
        item.artifact = content;
        item.updateArtifact = async (c) => { calls.updates.push({ guid: item.guid, ...c }); return !record.failUpdate; };
      }
      return item;
    },
  };
  return record;
}

export function makeItem(guid, type, { segments = [], props = null, parent_guid = null, style = null, record }) {
  const item = {
    guid, type, segments, props, parent_guid,
    children: null,
    _treeLoaded: false,
    getBlockStyle: () => style,
    async setHighlightLanguage(lang) { record.calls.highlights.push({ guid, lang }); return true; },
    async setSegments(segs) {
      record.calls.setSegments.push({ guid, segs });
      if (record.failSetSegments) return false;
      item.segments = segs;
      return true;
    },
    async setMetaProperties(p) {
      record.calls.metas.push({ guid, props: p });
      if (record.failMeta) return false;
      item.props = { ...item.props, ...p };
      return true;
    },
    async updateArtifact(c) {
      record.calls.updates.push({ guid, ...c });
      return !record.failUpdate;
    },
    async delete() {
      record.calls.deletes.push(guid);
      const i = record.items.indexOf(item);
      if (i >= 0) record.items.splice(i, 1);
      return true;
    },
    async getParent() {
      return record.items.find((it) => it.guid === parent_guid) ?? record;
    },
    async getTreeContext() {
      const childrenOf = (g) => record.items.filter((it) => it.parent_guid === g);
      const descendants = [];
      const collect = (g, depth) => {
        for (const child of childrenOf(g)) {
          descendants.push(child);
          child.children = childrenOf(child.guid);
          collect(child.guid, depth + 1);
        }
      };
      item.children = childrenOf(guid);
      collect(guid, 0);
      item._treeLoaded = true;
      return { ancestors: [], descendants };
    },
  };
  return item;
}

function insert(items, parentItem, afterItem, item) {
  // afterItem null means: first child of the parent, or top of page when there is no parent.
  if (afterItem) {
    const i = items.indexOf(afterItem);
    return items.splice(i < 0 ? items.length : i + 1, 0, item);
  }
  if (parentItem) {
    const p = items.indexOf(parentItem);
    return items.splice(p < 0 ? items.length : p + 1, 0, item);
  }
  return items.unshift(item);
}

export const textSegs = (line) => [{ type: 'text', text: line }];

// A code block whose children are the given source lines; pushes everything into record.items.
export function makeBlock(record, lines, { guid = `blk${record.items.length + 1}`, parent_guid = null, style = null } = {}) {
  const block = makeItem(guid, 'block', { parent_guid, style, record });
  record.items.push(block);
  lines.forEach((line, i) => {
    record.items.push(makeItem(`${guid}-l${i}`, 'text', { segments: textSegs(line), parent_guid: guid, record }));
  });
  return block;
}

export function makeUi() {
  const toasts = [];
  const ui = {
    toasts,
    injectedCss: [],
    panelTypes: {},
    addToaster(options) { toasts.push(options); },
    injectCSS(css) { ui.injectedCss.push(css); },
    registerCustomPanelType(id, fn) { ui.panelTypes[id] = fn; },
  };
  return ui;
}

export function makeEvents() {
  const handlers = new Map();
  const offs = [];
  let nextId = 1;
  return {
    offs,
    on(name, cb) { const id = `h${nextId}`; nextId += 1; handlers.set(id, { name, cb }); return id; },
    off(id) { offs.push(id); handlers.delete(id); },
    emit(name, event) {
      for (const entry of [...handlers.values()]) if (entry.name === name) entry.cb(event);
    },
  };
}