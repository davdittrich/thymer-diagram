// Shared fakes for Thymer records and line items (node:test unit tests only).

let nextGuid = 1;

// Fake record: items array is document order; children populate only via getTreeContext.
export function makeRecord(items = []) {
  const calls = { setSegments: [], deletes: [], highlights: [], metas: [], updates: [] };
  const record = {
    guid: 'rec1',
    failCreateAt: Infinity,
    failSetSegments: false,
    failMeta: false,
    failUpdate: false,
    failDelete: false,
    failMetaAt: 0, // 1-based number of the one setMetaProperties call that fails
    failUpdateAt: 0,
    failDeleteAt: 0,
    calls,
    items,
    async getLineItems(expandReferences) {
      // The plugin must never read transcluded lines.
      if (expandReferences !== false) throw new Error('getLineItems needs false');
      // Snapshots: own props copy (a stale read stays stale), everything else is the live item.
      return items.map((item) => {
        const snap = Object.create(item);
        snap.props = item.props ? { ...item.props } : item.props;
        return snap;
      });
    },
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
      }
      return item;
    },
  };
  return record;
}

export function makeItem(guid, type, { segments = [], props = null, parent_guid = null, style = null, record }) {
  const item = {
    guid, type, segments, props, parent_guid, record,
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
      if (record.failMeta || record.failMetaAt === record.calls.metas.length) return false;
      item.props = { ...item.props, ...p }; // the real SDK keeps a null value (test/app.mjs checks it live)
      return true;
    },
    async updateArtifact(c) {
      record.calls.updates.push({ guid, ...c });
      if (record.failUpdate || record.failUpdateAt === record.calls.updates.length) return false;
      item.artifact = { ...item.artifact, ...c };
      return true;
    },
    async delete() {
      record.calls.deletes.push(guid);
      if (record.failDelete || record.failDeleteAt === record.calls.deletes.length) return false; // item stays
      if (record.items.some((it) => it.parent_guid === guid)) return false; // the SDK refuses a parent with children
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
      const collect = (g) => {
        for (const child of childrenOf(g)) {
          descendants.push(child);
          child.children = childrenOf(child.guid);
          collect(child.guid);
        }
      };
      item.children = childrenOf(guid);
      collect(guid);
      item._treeLoaded = true;
      return { ancestors: [], descendants };
    },
  };
  return item;
}

function insert(items, parentItem, afterItem, item) {
  // afterItem null means: first child of the parent, or top of page when there is no parent.
  // Lines are found by guid: getLineItems hands out snapshots, as the real SDK hands out fresh objects.
  const at = (ref) => items.findIndex((it) => it.guid === ref.guid);
  if (afterItem) {
    const i = at(afterItem);
    return items.splice(i < 0 ? items.length : i + 1, 0, item);
  }
  if (parentItem) {
    const p = at(parentItem);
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

// An artifact line that holds a diagram's source in dg-code (dg-hash null = outdated picture).
export function makeDiagram(record, code, { guid = `dia${record.items.length + 1}`, hash = null, parent_guid = null } = {}) {
  const item = makeItem(guid, 'artifact', { props: { 'dg-code': code, 'dg-hash': hash }, parent_guid, record });
  item.artifact = { title: '', html: '' };
  record.items.push(item);
  return item;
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

// data.getLineItem over the given records: the live item, or null when no record holds it.
export function makeData(...records) {
  return {
    async getLineItem(guid) {
      for (const record of records) {
        const hit = record.items.find((item) => item.guid === guid);
        if (hit) return hit;
      }
      return null;
    },
  };
}

// --- Minimal DOM fake (panel and plugin tests) ---

export function makeEl(tag) {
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
    contains(other) { return other === node || node.children.some((c) => c.contains?.(other)); },
    prepend(child) { node.children.unshift(child); },
    replaceChildren(...children) { node.children = children; },
    addEventListener(type, fn) { (node._listeners[type] ??= []).push(fn); },
  };
  return node;
}

export const fire = (node, type) => {
  for (const fn of node._listeners[type] ?? []) fn({ type, target: node });
};

export function findByClass(root, cls) {
  if (root.className.split(' ').includes(cls)) return root;
  for (const child of root.children) {
    const hit = findByClass(child, cls);
    if (hit) return hit;
  }
  return null;
}

export function findByText(root, tag, text) {
  if (root.tagName === tag && root.textContent === text) return root;
  for (const child of root.children) {
    const hit = findByText(child, tag, text);
    if (hit) return hit;
  }
  return null;
}
