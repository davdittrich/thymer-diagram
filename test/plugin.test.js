import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createLineCommands } from 'thymer-line-commands';
import { makeRecord, makeItem, makeBlock, makeUi, makeEvents, makeData, makeEl, fire, findByClass, findByText, textSegs } from './fake-thymer.js';

// plugin.js imports panel.css as text (esbuild loader in the bundle); mirror it here.
let hooksInstalled = false;
function installCssLoader() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  registerHooks({
    load(url, context, next) {
      if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: 'export default ".dg-panel{}";' };
      return next(url, context);
    },
  });
}

const originals = {
  fetch: globalThis.fetch,
  AppPlugin: globalThis.AppPlugin,
  localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
  window: globalThis.window,
  document: globalThis.document,
};

const REGISTRY = Symbol.for('thymer.lineCommands');

afterEach(() => {
  delete globalThis[REGISTRY]; // one registry per window: every test starts with none
  globalThis.document = originals.document;
  globalThis.fetch = originals.fetch;
  globalThis.AppPlugin = originals.AppPlugin;
  if (originals.localStorage) Object.defineProperty(globalThis, 'localStorage', originals.localStorage);
  else delete globalThis.localStorage;
  globalThis.window = originals.window;
});

function installGlobals({ store } = {}) {
  globalThis.AppPlugin = class {};
  if (store === 'throwing') {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('localStorage blocked'); },
    });
  } else {
    const data = new Map();
    globalThis.localStorage = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => data.set(k, String(v)),
      _data: data,
    };
  }
}

async function loadPlugin() {
  installCssLoader();
  globalThis.AppPlugin = class {}; // import evaluates "extends AppPlugin"
  const mod = await import('../src/plugin.js?instance=' + Math.random());
  return mod;
}

// What Thymer gives a plugin besides ui and its configuration.
function wire(plugin, ui, { data = makeData(), guid = 'p1' } = {}) {
  plugin.ui = ui;
  plugin.events = makeEvents();
  plugin.data = data;
  plugin.getGuid = () => guid;
  plugin.getWorkspaceGuid = () => 'w1';
}

function startCommand({ record }) {
  const ui = makeUi();
  const commands = [];
  ui.addCommandPaletteCommand = (cmd) => commands.push(cmd);
  ui.getActivePanel = () => ({ getActiveRecord: () => record });
  return { ui, commands };
}

test('the draw command stores accepted consent under dg-consent:<origin>', async () => {
  installGlobals();
  const { Plugin } = await loadPlugin();
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  const { ui, commands } = startCommand({ record });

  const confirms = [];
  globalThis.window = { confirm: (msg) => { confirms.push(msg); return true; } };
  let fetched = 0;
  globalThis.fetch = async () => { fetched += 1; return { status: 200, headers: { get: () => 'image/svg+xml' }, text: async () => '<svg/>' }; };

  const plugin = new Plugin();
  wire(plugin, ui);
  plugin.getConfiguration = () => ({ custom: { krokiUrl: 'https://kroki.io' } });
  plugin.onLoad();

  await commands[0].onSelected();
  assert.deepEqual(confirms, ['Send diagram text to https://kroki.io?']);
  assert.equal(fetched, 1);
  assert.equal(globalThis.localStorage.getItem('dg-consent:https://kroki.io'), '1');

  // A second draw reuses the stored consent without asking again.
  globalThis.window = { confirm: () => assert.fail('consent already stored') };
  const record2 = makeRecord();
  makeBlock(record2, ['mermaid', 'other']);
  ui.getActivePanel = () => ({ getActiveRecord: () => record2 });
  await commands[0].onSelected();
  assert.equal(fetched, 2);
});

test('declined consent is not stored and prompts again next time', async () => {
  installGlobals();
  const { Plugin } = await loadPlugin();
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const { ui, commands } = startCommand({ record });

  const confirms = [];
  globalThis.window = { confirm: (msg) => { confirms.push(msg); return confirms.length > 1; } };
  // Count instead of assert.fail: the client catches anything fetch throws.
  let fetched = 0;
  globalThis.fetch = async () => { fetched += 1; throw new Error('fetched while declined'); };

  const plugin = new Plugin();
  wire(plugin, ui);
  plugin.getConfiguration = () => ({ custom: {} });
  plugin.onLoad();

  await commands[0].onSelected();
  assert.equal(fetched, 0, 'no fetch while declined');
  assert.equal(globalThis.localStorage.getItem('dg-consent:https://kroki.io'), null);
  await commands[0].onSelected();
  assert.equal(confirms.length, 2);
});

test('a throwing localStorage falls back to per-session memory', async () => {
  installGlobals({ store: 'throwing' });
  const { Plugin } = await loadPlugin();
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'x']);
  const { ui, commands } = startCommand({ record });

  let confirms = 0;
  globalThis.window = { confirm: () => { confirms += 1; return true; } };
  globalThis.fetch = async () => ({ status: 200, headers: { get: () => 'image/svg+xml' }, text: async () => '<svg/>' });

  const plugin = new Plugin();
  wire(plugin, ui);
  plugin.getConfiguration = () => ({ custom: {} });
  plugin.onLoad();

  await commands[0].onSelected();
  await commands[0].onSelected();
  assert.equal(confirms, 1, 'memory remembers the accepted origin');
});

test('the draw command toasts when no page is open', async () => {
  installGlobals();
  const { Plugin } = await loadPlugin();
  const { ui, commands } = startCommand({ record: null });
  const plugin = new Plugin();
  wire(plugin, ui);
  plugin.getConfiguration = () => ({ custom: {} });
  plugin.onLoad();

  await commands[0].onSelected();
  assert.deepEqual(ui.toasts.map((t) => t.message), ['Open a page first.']);
});
test('the edit command toasts when no page is open', async () => {
  installGlobals();
  const { Plugin } = await loadPlugin();
  const { ui, commands } = startCommand({ record: null });
  ui.createPanel = () => assert.fail('no panel without a page');
  const plugin = new Plugin();
  wire(plugin, ui);
  plugin.getConfiguration = () => ({ custom: {} });
  plugin.onLoad();

  await commands[1].onSelected();
  assert.deepEqual(ui.toasts.map((t) => t.message), ['Open a page first.']);
});

// --- Line commands: !diagram [type] and !diagram-draw ---

const STARTER = 'mermaid\ngraph LR\n  A --> B';
const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 2)); };
const booted = [];
const bootDoc = { createElement: makeEl, addEventListener() {}, removeEventListener() {}, querySelector: () => null };

// A closing panel removes its listeners from the document, which the shared afterEach has already restored.
afterEach(() => {
  const restored = globalThis.document;
  globalThis.document = bootDoc;
  for (const { events, panels } of booted.splice(0)) for (const panel of panels) events.emit('panel.closed', { panel });
  globalThis.document = restored;
});

// Loads the plugin with the real panel on a DOM fake; ui.createPanel hands out one fake panel per call.
// lateMount: like real Thymer, mount the custom panel type on a later tick, after navigateToCustomType returned.
async function boot({ record, activeRecord = record, config = { custom: {} }, lateMount = false } = {}) {
  installGlobals();
  globalThis.localStorage.setItem('dg-consent:https://kroki.io', '1');
  globalThis.document = bootDoc;
  const fetched = [];
  globalThis.fetch = async (url) => {
    fetched.push(url);
    return { status: 200, headers: { get: () => 'image/svg+xml' }, text: async () => '<svg>drawn</svg>' };
  };
  const { Plugin } = await loadPlugin();
  const { ui, commands } = startCommand({ record: activeRecord });
  const panels = [];
  ui.createPanel = async () => {
    const panel = {
      dom: makeEl('div'),
      getElement() { return this.dom; },
      setTitle() {},
      navigateToCustomType(id) {
        if (lateMount) setTimeout(() => ui.panelTypes[id](panel), 0);
        else ui.panelTypes[id](panel);
      },
    };
    panels.push(panel);
    return panel;
  };
  const plugin = new Plugin();
  wire(plugin, ui, { data: makeData(...[record, activeRecord].filter(Boolean)) });
  plugin.getConfiguration = () => config;
  plugin.onLoad();
  booted.push({ events: plugin.events, panels });
  const reg = globalThis[REGISTRY];
  return { plugin, ui, commands, panels, fetched, reg, run: (name, args, line) => reg.commands.get(name).run(args, line) };
}

const addLine = (record, guid, text, parent_guid = null) => {
  const item = makeItem(guid, 'text', { segments: textSegs(text), parent_guid, record });
  record.items.push(item);
  return item;
};
const guids = (record) => record.items.map((item) => item.guid);
const editorOf = (panel) => findByClass(panel.dom, 'dg-editor');
const save = async (panel, code = 'mermaid\ngraph LR\n  A --> B') => {
  editorOf(panel).value = code;
  fire(findByText(panel.dom, 'button', 'Save'), 'click');
  await settle();
};
const artifactsOf = (record) => record.items.filter((item) => item.type === 'artifact');
// Simulates an edit that lands while the command awaits the page: hook one read of the line.
const editDuring = (line, text = '!diagram dot') => {
  const { record } = line;
  const read = record.getLineItems;
  record.getLineItems = async (...args) => {
    const items = await read(...args);
    line.segments = textSegs(text);
    return items;
  };
};

test('onLoad registers !diagram and !diagram-draw; after onUnload a late run does nothing', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram mermaid');
  const { plugin, reg, panels, ui, run } = await boot({ record });
  assert.deepEqual([...reg.commands.keys()].sort(), ['diagram', 'diagram-draw']);

  const late = [reg.commands.get('diagram').run, reg.commands.get('diagram-draw').run];
  plugin.onUnload();
  assert.deepEqual([...reg.commands.keys()], []);
  for (const fn of late) await fn('mermaid', cmd);
  assert.deepEqual(guids(record), ['cmd']);
  assert.equal(panels.length, 0);
  assert.deepEqual(ui.toasts, []);
  assert.equal(typeof run, 'function');
});

test('!diagram Mermaid deletes the line, opens the editor on "mermaid" with no Kroki request, and Save lands in its place', async () => {
  const record = makeRecord();
  addLine(record, 'a', 'a');
  const cmd = addLine(record, 'cmd', '!diagram Mermaid');
  addLine(record, 'b', 'b');
  const { run, panels, fetched } = await boot({ record });

  await run('diagram', 'Mermaid', cmd);
  await settle();
  assert.deepEqual(guids(record), ['a', 'b']);
  assert.equal(panels.length, 1);
  assert.equal(editorOf(panels[0]).value, 'mermaid\n');
  assert.equal(fetched.length, 0);

  await save(panels[0]);
  const [art] = artifactsOf(record);
  assert.deepEqual(guids(record), ['a', art.guid, 'b']);
  assert.deepEqual(record.calls.creates.map((c) => [c.parent, c.after]), [[null, 'a']]);
});

test('a panel that mounts after navigateToCustomType returns still gets the text and the anchor', async () => {
  const record = makeRecord();
  addLine(record, 'a', 'a');
  const cmd = addLine(record, 'cmd', '!diagram mermaid');
  addLine(record, 'b', 'b');
  const { run, panels } = await boot({ record, lateMount: true });

  await run('diagram', 'mermaid', cmd);
  await settle();
  assert.equal(editorOf(panels[0]).value, 'mermaid\n');
  await save(panels[0]);
  const [art] = artifactsOf(record);
  assert.deepEqual(guids(record), ['a', art.guid, 'b']);
});

test('a failing navigation clears the pending diagram so a later editor does not take it', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram mermaid');
  const { run, ui } = await boot({ record });
  ui.createPanel = async () => ({ navigateToCustomType() { throw new Error('nav'); } });
  await run('diagram', 'mermaid', cmd);
  const panel = { dom: makeEl('div'), getElement() { return this.dom; }, setTitle() {} };
  ui.panelTypes['diagram-editor'](panel);
  await settle();
  assert.notEqual(editorOf(panel)?.value, 'mermaid\n');
});

test('!diagram alone opens the Mermaid starter', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram');
  const { run, panels, fetched } = await boot({ record });
  await run('diagram', '', cmd);
  await settle();
  assert.deepEqual(guids(record), []);
  assert.equal(editorOf(panels[0]).value, STARTER);
  assert.equal(fetched.length, 0);
});

test('!diagram with an unknown type leaves the line, opens nothing and shows the valid form', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram nosuch');
  const { run, panels, ui } = await boot({ record });
  await run('diagram', 'nosuch', cmd);
  assert.deepEqual(guids(record), ['cmd']);
  assert.deepEqual(record.calls.deletes, []);
  assert.equal(panels.length, 0);
  assert.equal(ui.toasts.length, 1);
  assert.match(ui.toasts[0].message, /nosuch/);
  assert.match(ui.toasts[0].message, /!diagram \[?<?type/i);
});

test('a childless first child is deleted and the diagram lands first under the parent', async () => {
  const record = makeRecord();
  addLine(record, 'P', 'parent');
  const cmd = addLine(record, 'cmd', '!diagram dot', 'P');
  addLine(record, 'c2', 'second', 'P');
  const { run, panels } = await boot({ record });

  await run('diagram', 'dot', cmd);
  await settle();
  assert.deepEqual(guids(record), ['P', 'c2']);
  await save(panels[0], 'dot\ndigraph { a -> b }');
  const [art] = artifactsOf(record);
  assert.deepEqual(guids(record), ['P', art.guid, 'c2']);
  assert.equal(art.parent_guid, 'P');
  assert.deepEqual(record.calls.creates.map((c) => [c.parent, c.after]), [['P', null]]);
});

test('a childless line that is first on the page is deleted and the diagram lands first on the page', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram mermaid');
  addLine(record, 'x', 'x');
  const { run, panels } = await boot({ record });

  await run('diagram', 'mermaid', cmd);
  await settle();
  await save(panels[0]);
  const [art] = artifactsOf(record);
  assert.deepEqual(guids(record), [art.guid, 'x']);
  assert.deepEqual(record.calls.creates.map((c) => [c.parent, c.after]), [[null, null]]);
});

test('a childless line after a nested sibling lands after that sibling, under its parent', async () => {
  const record = makeRecord();
  addLine(record, 'P', 'parent');
  addLine(record, 's1', 'sibling', 'P');
  const cmd = addLine(record, 'cmd', '!diagram dot', 'P');
  const { run, panels } = await boot({ record });
  await run('diagram', 'dot', cmd);
  await settle();
  await save(panels[0], 'dot\ndigraph { a -> b }');
  const [art] = artifactsOf(record);
  assert.deepEqual(guids(record), ['P', 's1', art.guid]);
  assert.equal(art.parent_guid, 'P');
});

test('a command line with children is cleared, never deleted, and the diagram lands right after it', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram mermaid');
  addLine(record, 'k', 'kid', 'cmd');
  const { run, panels } = await boot({ record });

  await run('diagram', 'mermaid', cmd);
  await settle();
  assert.deepEqual(record.calls.deletes, []);
  assert.deepEqual(cmd.segments, []);
  assert.equal(panels.length, 1);
  await save(panels[0]);
  assert.deepEqual(record.calls.creates.map((c) => [c.parent, c.after]), [[null, 'cmd']]);
});

test('a line edited between the Enter and the delete is left alone', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram mermaid');
  const stale = Object.create(cmd, { segments: { value: textSegs('!diagram mermaid'), writable: true } }); // what run read
  editDuring(cmd);
  const { run, panels, ui } = await boot({ record });

  await run('diagram', 'mermaid', stale);
  assert.deepEqual(guids(record), ['cmd']);
  assert.deepEqual(record.calls.deletes, []);
  assert.deepEqual(cmd.segments, textSegs('!diagram dot'));
  assert.equal(panels.length, 0);
  assert.match(ui.toasts[0].message, /run the command again/);
});

test('a parent line edited while the command runs is not cleared', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram mermaid');
  addLine(record, 'k', 'kid', 'cmd');
  const stale = Object.create(cmd, { segments: { value: textSegs('!diagram mermaid'), writable: true } });
  editDuring(cmd);
  const { run, panels, ui } = await boot({ record });

  await run('diagram', 'mermaid', stale);
  assert.deepEqual(record.calls.setSegments, []);
  assert.deepEqual(cmd.segments, textSegs('!diagram dot'));
  assert.equal(panels.length, 0);
  assert.match(ui.toasts[0].message, /run the command again/);
});

test('a line that vanished, a refused delete and a failed read each stop with the same toast and open nothing', async () => {
  for (const [name, arrange] of [
    ['vanished', (record, cmd) => { const read = record.getLineItems; record.getLineItems = async (...a) => { const r = [...(await read(...a))]; record.items.splice(record.items.indexOf(cmd), 1); return r; }; }],
    ['refused', (record) => { record.failDelete = true; }],
    ['throws', (record) => { record.getLineItems = async () => { throw new Error('boom'); }; }],
  ]) {
    const record = makeRecord();
    const cmd = addLine(record, 'cmd', '!diagram mermaid');
    arrange(record, cmd);
    const { run, panels, ui } = await boot({ record });
    await run('diagram', 'mermaid', cmd);
    assert.equal(panels.length, 0, name);
    assert.equal(ui.toasts.length, 1, name);
    assert.match(ui.toasts[0].message, /run the command again/, name);
  }
});

test('!diagram-draw deletes the line and draws the page of that line', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  const cmd = addLine(record, 'cmd', '!diagram-draw');
  const other = makeRecord(); // the active panel shows another page
  const { run, ui, fetched } = await boot({ record, activeRecord: other });

  await run('diagram-draw', '', cmd);
  assert.ok(!guids(record).includes('cmd'));
  assert.equal(fetched.length, 1);
  assert.equal(artifactsOf(record).length, 1);
  assert.match(ui.toasts.at(-1).message, /^Drawn: 0, converted: 1, unchanged: 0, failed: 0/);
});

test('!diagram-draw with a line that changed draws nothing', async () => {
  const record = makeRecord();
  makeBlock(record, ['mermaid', 'graph TD']);
  const cmd = addLine(record, 'cmd', '!diagram-draw');
  const stale = Object.create(cmd, { segments: { value: textSegs('!diagram-draw'), writable: true } });
  editDuring(cmd, '!diagram-draw now');
  const { run, ui, fetched } = await boot({ record });
  await run('diagram-draw', '', stale);
  assert.equal(fetched.length, 0);
  assert.deepEqual(ui.toasts.map((t) => t.message).filter((m) => m.startsWith('Drawn')), []);
  assert.ok(guids(record).includes('cmd'));
});

test('!diagram tells the user when the editor panel cannot open, after the line is gone', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram dot');
  const { run, ui, panels } = await boot({ record });
  ui.createPanel = async () => { throw new Error('no panel'); };
  await run('diagram', 'dot', cmd);
  assert.equal(panels.length, 0);
  assert.equal(ui.toasts.at(-1).message, 'Could not open the diagram editor: no panel');
  assert.deepEqual(guids(record), []);
});

test('the plugin declares unloaded as false until onUnload runs', async () => {
  installGlobals();
  const { Plugin } = await loadPlugin();
  const plugin = new Plugin();
  assert.equal(plugin.unloaded, false);
});

test('!diagram-draw tells the user when the page read fails after the line is gone', async () => {
  const record = makeRecord();
  addLine(record, 'P', 'parent');
  const cmd = addLine(record, 'cmd', '!diagram-draw', 'P');
  const { run, ui } = await boot({ record });
  const read = record.getLineItems;
  let reads = 0; // the first read is removeCommandLine's; the page read of drawPage fails
  record.getLineItems = async (...a) => { if (reads++) throw new Error('read failed'); return read(...a); };
  await run('diagram-draw', '', cmd);
  assert.match(ui.toasts.at(-1).message, /^Draw failed: read failed/);
});

test('write refuses a changed line, a missing line and a non-text line, and writes an unchanged one', async () => {
  const record = makeRecord();
  const line = addLine(record, 'l', '!');
  const block = makeItem('blk', 'block', { segments: textSegs('!'), record });
  record.items.push(block);
  const { reg } = await boot({ record });
  const write = reg.copies.get('p1').write;

  assert.equal(await write('l', '!diagram', textSegs('!x')), false, 'changed since the list opened');
  assert.deepEqual(line.segments, textSegs('!'));
  assert.equal(await write('nope', '!diagram', textSegs('!')), false);
  assert.equal(await write('blk', '!diagram', textSegs('!')), false);
  assert.deepEqual(block.segments, textSegs('!'));
  assert.equal(await write('l', '!diagram', textSegs('!')), true);
  assert.deepEqual(line.segments, textSegs('!diagram'));
  assert.equal(await write('l', '', undefined), true);
  assert.deepEqual(line.segments, []);
  line.setSegments = async () => { throw new Error('sdk'); };
  assert.equal(await write('l', 'x', undefined), false, 'a throw never rejects');
});

test('a register another plugin blocks shows a toast that names the command', async () => {
  const record = makeRecord();
  const other = createLineCommands({ events: makeEvents(), ui: makeUi(), data: makeData(), plugin: 'other', workspace: 'w1', write: async () => true });
  assert.equal(other.register({ name: 'diagram', description: 'x', run() {} }), true);
  const { ui, reg } = await boot({ record });
  assert.equal(ui.toasts.length, 1);
  assert.match(ui.toasts[0].message, /!diagram\b(?!-)/);
  assert.ok(reg.commands.has('diagram-draw'));
});

test('Enter on a command line runs !diagram through the shared handler', async () => {
  const record = makeRecord();
  addLine(record, 'cmd', '!diagram dot');
  const { plugin, panels } = await boot({ record });
  plugin.events.emit('lineitem.created', {
    source: { isLocal: true }, lineItemGuid: 'enter1', afterGuid: 'cmd', type: 'text', recordGuid: 'rec1',
  });
  await settle();
  assert.deepEqual(guids(record), []);
  assert.equal(editorOf(panels[0]).value, 'dot\n');
});

test('the palette Edit command opens the starter after a line command: no stale text, config read again', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram dot');
  const config = { custom: {} };
  const { run, commands, panels } = await boot({ record, config });
  await run('diagram', 'dot', cmd);
  await settle();
  assert.equal(editorOf(panels[0]).value, 'dot\n');

  config.custom.krokiUrl = 'https://kroki.example';
  await commands[1].onSelected();
  await settle();
  assert.equal(panels.length, 2);
  assert.equal(editorOf(panels[1]).value, STARTER);
  assert.equal(findByClass(panels[1].dom, 'dg-status').textContent, 'https://kroki.example');
});

test('the line command reads the Kroki address again for its panel', async () => {
  const record = makeRecord();
  const cmd = addLine(record, 'cmd', '!diagram dot');
  const config = { custom: {} };
  const { run, panels } = await boot({ record, config });
  config.custom.krokiUrl = 'https://kroki.example';
  await run('diagram', 'dot', cmd);
  await settle();
  assert.equal(findByClass(panels[0].dom, 'dg-status').textContent, 'https://kroki.example');
});
