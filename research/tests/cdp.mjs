// Attach to the Thymer desktop app (started with --remote-debugging-port=9222).
// CLI: node research/tests/cdp.mjs '<js expression>' prints the value from the workspace page.
// Never pass a secret as the expression; import attach() and read it from process.env.
// Add a probe plugin by UI: Ctrl+P, "Plugins", "Add plugin", "Create a plugin". Editors are CodeMirror 6 in a shadow
// root: .id--body-{conf,code} .modal-cm-editor, then .cm-content.cmTile (.view or .root.view) and view.dispatch().
// Then click .id--secondary-btn (Preview) and .id--ok-btn (Save). Remove: the plugin's "..." menu in the Plugins panel.
// Never call window.refreshPlugin here: it overwrites whichever plugin has Hot Reload on.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export async function attach() {
  // CRI_FROM: a directory whose node_modules holds chrome-remote-interface.
  const from = process.env.CRI_FROM ? pathToFileURL(`${process.env.CRI_FROM}/x.js`) : import.meta.url;
  const CDP = createRequire(from)('chrome-remote-interface');
  // CDP_PORT: a debugger other than the desktop app, for example a browser for the web run.
  const cdp = await CDP({ port: Number(process.env.CDP_PORT ?? 9222), target: (ts) => ts.find((t) => t.type === 'page' && new URL(t.url).hostname.endsWith('.thymer.com')) });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await cdp.Runtime.evaluate({ expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  /** Sends one key. modifiers: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift. */
  const key = async (name, code, keyCode, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await cdp.Input.dispatchKeyEvent({ type, key: name, code, windowsVirtualKeyCode: keyCode, modifiers });
    }
  };
  const click = async (x, y) => {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await cdp.Input.dispatchMouseEvent({ type, x, y, button: 'left', clickCount: 1 });
    }
  };
  return { cdp, evaluate, key, click };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const t = await attach();
  console.log(JSON.stringify(await t.evaluate(process.argv[2]), null, 2));
  await t.cdp.close();
}
