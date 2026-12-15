import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { makeRecord, makeBlock, makeUi } from './fake-thymer.js';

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
};

afterEach(() => {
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

function startCommand({ krokiUrl = 'https://kroki.io', record }) {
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
  plugin.ui = ui;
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
  plugin.ui = ui;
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
  plugin.ui = ui;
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
  plugin.ui = ui;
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
  plugin.ui = ui;
  plugin.getConfiguration = () => ({ custom: {} });
  plugin.onLoad();

  await commands[1].onSelected();
  assert.deepEqual(ui.toasts.map((t) => t.message), ['Open a page first.']);
});
