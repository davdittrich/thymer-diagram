// End-to-end verification inside the Thymer desktop app over CDP (port 9222).
// Loads dist/plugin.js as an unsaved draft plugin, drives both commands through
// the command palette on a scratch page, and checks the SDK invariants the
// design depends on. Never calls window.refreshPlugin. Cleans up after itself.
//
// Usage: node test/app.mjs  (desktop app started with --remote-debugging-port=9222)
//
// Hard prerequisites this script enforces instead of guessing around:
//   * no stuck plugin-editor dialogs may be open at startup (it closes them,
//     and fails loudly if one resists);
//   * a minimal draft must load before the real bundle is tried, so a broken
//     harness never masquerades as a broken plugin.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { attach } from '../research/tests/cdp.mjs';

const t = await attach();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (x) => t.evaluate(x);

const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok: Boolean(ok), info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ` — ${info}` : ''}`);
};
const skip = (name, why) => {
  results.push({ name, ok: null, info: why });
  console.log(`SKIP  ${name} — ${why}`);
};

// --- Scoped DOM helpers ------------------------------------------------------
// Every draft-modal interaction is scoped to the single modal that owns
// .id--body-conf; stale or duplicate dialogs fail the run instead of absorbing
// the clicks.

const SHADOW_FIND = `const find=(r,s)=>{for(const e of r.querySelectorAll('*')){if(e.matches(s))return e;if(e.shadowRoot){const x=find(e.shadowRoot,s);if(x)return x}}return null};`;

const codeBodies = () => ev(`document.querySelectorAll('.id--body-code').length`);

// The plugin editor is a panel (.is-code-editor), closed by its own Cancel
// button, labelled Discard Draft while a preview runs. Never click a bare "x": the app's window-close control is one.
const closeDialogs = async () => {
  for (let i = 0; i < 12; i += 1) {
    // Either button is only shown on the Configuration tab.
    await ev(`document.querySelector('.is-code-editor .id--tab-conf')?.click()`);
    await sleep(300);
    const pos = await ev(`(()=>{const e=[...document.querySelectorAll('.is-code-editor button,.is-code-editor [role=button],.is-code-editor div,.is-code-editor span')].filter(e=>e.offsetParent&&['Cancel','Discard Draft'].includes(e.textContent.trim())).pop();if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
    if (!pos) break;
    await t.click(...pos);
    await sleep(700);
  }
};

const clickText = async (label) => {
  const pos = await ev(`(()=>{const e=[...document.querySelectorAll('button,[role=button],div,span,a,li')].filter(e=>e.offsetParent&&e.textContent.trim()===${JSON.stringify(label)}).pop();if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
  if (!pos) throw new Error(`not found on screen: ${label}`);
  await t.click(...pos);
  await sleep(900);
};

const key = async (k, code, vk, modifiers = 0, text) => {
  await t.cdp.Input.dispatchKeyEvent({ type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) });
  await t.cdp.Input.dispatchKeyEvent({ type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  await sleep(700);
};

const palette = async (query) => {
  await key('p', 'KeyP', 80, 2);
  await sleep(500);
  for (const ch of query) await t.cdp.Input.dispatchKeyEvent({ type: 'char', text: ch });
  await sleep(700);
  await key('Enter', 'Enter', 13, 0, '\r');
  await sleep(1200);
};

const poll = async (fn, timeoutMs = 15000, step = 500) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) return null;
    await sleep(step);
  }
};

// The single open draft modal (throws when zero or several are stacked).
const oneModal = async () => {
  const n = await codeBodies();
  if (n !== 1) throw new Error(`expected exactly one plugin-editor dialog, found ${n}`);
  return ev(`(()=>{${SHADOW_FIND}
   return find(document,'.id--body-conf')?'ok':'nofind'})()`);
};

const pasteDraft = (code, name) => {
  const confJson = JSON.stringify({ name, icon: 'ti-puzzle', description: 'temporary test draft' }, null, 2);
  return ev(`(()=>{${SHADOW_FIND}
   const modal=find(document,'.id--body-conf')?.parentElement;
   if(!modal)return 'no modal';
   const bodies=modal.querySelectorAll('.id--body-code');
   if(bodies.length!==1)return 'stray code bodies '+bodies.length;
   for(const [k,text] of [['conf',${JSON.stringify(confJson)}],['code',${JSON.stringify(code)}]]){
     const b=find(modal,'.id--body-'+k);if(!b)return 'missing '+k;
     const ed=find(b,'.modal-cm-editor')||b;const c=find(ed.shadowRoot||ed,'.cm-content');if(!c)return 'no editor '+k;
     const tile=c.cmTile||c.cmView;const v=tile&&(tile.view||tile.root&&tile.root.view);if(!v)return 'no view '+k;
     v.dispatch({changes:{from:0,to:v.state.doc.length,insert:text}});
   }
   return 'pasted'})()`);
};

const pasteVerified = async (code, name) => {
  const out = await pasteDraft(code, name);
  if (out !== 'pasted') throw new Error(`paste failed: ${out}`);
  const len = await ev(`(()=>{${SHADOW_FIND}
   const b=find(document,'.id--body-code');const ed=find(b,'.modal-cm-editor')||b;const c=find(ed.shadowRoot||ed,'.cm-content');
   const tile=c.cmTile||c.cmView;const v=tile&&(tile.view||tile.root&&tile.root.view);
   return v?v.state.doc.length:-1})()`);
  if (Math.abs(len - code.length) > 4) throw new Error(`editor doc length ${len} != pasted ${code.length}`);
};

const clickPreview = () => clickText('Preview');

// --- Preflight -----------------------------------------------------------------

await closeDialogs();
if (await codeBodies() !== 0) {
  console.error('FAIL  preflight: a plugin-editor dialog resists closing; close it in the app and rerun.');
  process.exit(1);
}

const bundle = readFileSync(new URL('../dist/plugin.js', import.meta.url), 'utf8');
// Thymer instantiates the bundle's plugins.Plugin itself (an appended
// `class Plugin` is ignored), so hook its onLoad to capture the instance.
const draftCode = `${bundle}
const dgOnLoad = plugins.Plugin.prototype.onLoad;
plugins.Plugin.prototype.onLoad = function () { window.__dg = this; return dgOnLoad.call(this); };
`;
const SOURCE = ['mermaid', 'flowchart TD', '  A[Start] --> B{ok?}'];
const EXPECTED_HASH = createHash('sha256').update(SOURCE.join('\n')).digest('hex');

let recordGuid = null;
let panelsBeforeIds = new Set();
let hadConsent = '1';

try {
  // --- Load a minimal draft first to prove the harness -------------------------
  await palette('Plugins');
  await clickText('Add plugin');
  await clickText('Create a plugin');
  await sleep(1500);
  await oneModal();
  await ev(`(()=>{const tab=document.querySelector('.id--tab-code');if(tab)tab.click();return 1})()`);
  await sleep(600);
  await pasteVerified('class Plugin extends AppPlugin { onLoad() { window.__dgSmoke = this; } }', 'DG smoke');
  await ev('delete window.__dgSmoke;');
  await clickPreview();
  const smoke = await poll(() => ev('window.__dgSmoke ? 1 : null'), 10000);
  check('draft harness loads a minimal plugin', Boolean(smoke));
  if (!smoke) throw new Error('minimal draft did not load; aborting before the real bundle');

  // --- Now the real bundle ------------------------------------------------------
  await pasteVerified(draftCode, 'DG app test');
  await ev('delete window.__dg;');
  await clickPreview();
  const loaded = await poll(() => ev('window.__dg && window.__dg.ui ? 1 : null'), 20000);
  check('draft plugin loads the bundle and runs onLoad', Boolean(loaded));
  if (!loaded) throw new Error('bundle draft produced no instance');

  // Keep the editor open: discarding the draft would unload the instance.
  panelsBeforeIds = new Set(JSON.parse(await ev('JSON.stringify(window.__dg.ui.getPanels().map(p=>p.getId()))')));

  // --- Scratch page + SDK invariants -------------------------------------------
  const setup = await ev(`(async()=>{const p=window.__dg;const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
   const col=(await p.data.getAllCollections()).find(c=>c.getName()==='Notes');
   window.__rec=col.createRecord('DG app test scratch');await wait(2000);
   const rec=p.data.getRecord(window.__rec);
   const blk=await rec.createLineItem(null,null,'block',null,null);
   let prev=null;for(const line of ${JSON.stringify(SOURCE)}){prev=await rec.createLineItem(blk,prev,'text',[{type:'text',text:line}],null)}
   const aaa=await rec.createLineItem(null,null,'text',[{type:'text',text:'AAA-order'}],null);
   await wait(500);
   const bbb=await rec.createLineItem(null,aaa,'text',[{type:'text',text:'BBB-order'}],null);
   // A new panel: navigating the editor's panel away discards the preview.
   const sp=await p.ui.createPanel();
   sp.navigateTo({type:'edit_panel',rootId:window.__rec,subId:null,workspaceGuid:p.getWorkspaceGuid()});
   p.ui.setActivePanel(sp);
   await wait(1500);
   return 'ok'})()`);
  recordGuid = await ev('window.__rec');
  check('scratch page created', setup === 'ok');

  // Pre-seed consent so the draw command never needs a confirm dialog; cleanup
  // removes it again so the test never leaves a standing consent behind.
  hadConsent = await ev(`localStorage.getItem('dg-consent:https://kroki.io')`);
  await ev(`localStorage.setItem('dg-consent:https://kroki.io','1'); 'seeded'`);

  const invariants = JSON.parse(await ev(`(async()=>{const p=window.__dg;const rec=p.data.getRecord(window.__rec);
   const all=await rec.getLineItems(false);
   const blk=all.find(i=>i.type==='block');
   const {descendants}=await blk.getTreeContext();
   const lines=descendants.map(c=>c.segments.map(s=>s.text).join(''));
   const top=all.filter(i=>!i.parent_guid||i.parent_guid===rec.guid);
   const aaa=top.find(i=>i.segments?.[0]?.text==='AAA-order');const bbb=top.find(i=>i.segments?.[0]?.text==='BBB-order');
   return JSON.stringify({lines,order:aaa&&bbb?top.indexOf(aaa)<top.indexOf(bbb):null,parented:!!(aaa&&(aaa.parent_guid==null||aaa.parent_guid===rec.guid))})})()`));
  check('createLineItem preserves leading spaces and markdown prefixes',
    JSON.stringify(invariants.lines) === JSON.stringify(SOURCE), JSON.stringify(invariants.lines));
  check('top-level getLineItems(false) keeps page order', invariants.order && invariants.parented);

  // --- CORS from the Thymer origin ----------------------------------------------
  const cors = await ev(`(async()=>{try{const r=await fetch('https://kroki.io/mermaid/svg',{method:'POST',headers:{'Content-Type':'text/plain'},body:'flowchart TD\\n A-->B'});return JSON.stringify({status:r.status,ct:r.headers.get('content-type')})}catch(e){return 'ERR '+e.message}})()`);
  const corsInfo = typeof cors === 'string' ? cors : JSON.stringify(cors);
  check('browser CORS to kroki.io works from the Thymer origin',
    corsInfo.includes('200') && corsInfo.includes('svg'), corsInfo);

  // --- Draw command through the palette -----------------------------------------
  await palette('Draw diagrams');
  const drawn = await poll(async () => {
    const found = await ev(`(async()=>{const p=window.__dg;const rec=p.data.getRecord(window.__rec);
     const all=await rec.getLineItems(false);const blk=all.find(i=>i.type==='block');
     if(!blk)return null;
     const art=all.find(i=>i.type==='artifact'&&i.props&&i.props['dg-src']===blk.guid);
     return art?JSON.stringify({hash:art.props['dg-hash']}):null})()`);
    return found ? JSON.parse(found) : null;
  }, 30000);
  check('draw command creates a tagged artifact', drawn !== null, drawn ? `dg-hash ${drawn.hash}` : 'no artifact appeared');
  check('artifact dg-hash matches the normalized source hash', drawn?.hash === EXPECTED_HASH, `${drawn?.hash} vs ${EXPECTED_HASH}`);

  // --- Artifact line rendering: expand and measure -------------------------------
  const expanded = await poll(async () => {
    const probe = await ev(`(()=>{const item=[...document.querySelectorAll('[class*=listitem-artifact]')].pop();if(!item)return null;
     if(String(item.className).includes('folded')){const r=item.getBoundingClientRect();window.__expando=[r.x-17,r.y+r.height/2];return 'collapsed'}
     const frame=item.querySelector('iframe');if(!frame)return 'no-frame';
     const rect=frame.getBoundingClientRect();
     return JSON.stringify({h:Math.round(rect.height),w:Math.round(rect.width),sandbox:frame.getAttribute('sandbox'),csp:(frame.srcdoc||'').match(/Content-Security-Policy"[^>]*/i)?.[0].slice(0,200)??null})})()`);
    if (probe === 'collapsed') {
      const pos = await ev('window.__expando');
      if (pos) { await t.click(...pos); await sleep(1500); }
      return null;
    }
    if (probe && probe !== 'no-frame') return probe;
    return null;
  }, 20000);
  if (expanded) {
    const frame = JSON.parse(expanded);
    check('artifact iframe renders with height > 0', frame.h > 0, JSON.stringify(frame));
    check('artifact iframe is sandboxed to scripts only', frame.sandbox === 'allow-scripts', String(frame.sandbox));
    check('artifact iframe carries a CSP', Boolean(frame.csp), String(frame.csp));
  } else {
    check('artifact iframe renders with height > 0', false, 'no expanded iframe found');
  }

  // --- Large artifact storage ------------------------------------------------------
  const big = JSON.parse(await ev(`(async()=>{const p=window.__dg;const rec=p.data.getRecord(window.__rec);
   const html='<!--'+'x'.repeat(600000)+'-->';
   const line=await rec.createArtifact(null,null,{title:'DG big',html});if(!line)return '{"filesize":null}';
   await new Promise(r=>setTimeout(r,1500));
   const fresh=(await rec.getLineItems(false)).find(i=>i.guid===line.guid);
   const blob=await fresh.getBlob();
   return JSON.stringify({filesize:fresh.props?.filesize??blob?.size??null,blobSize:blob?.size??null})})()`));
  check('artifact stores >512 KiB of encoded HTML', (big.filesize ?? big.blobSize) >= 512 * 1024, JSON.stringify(big));

  // --- Edit command opens the panel -------------------------------------------------
  await palette('Edit diagrams');
  const editor = await poll(() => ev(`(()=>{${SHADOW_FIND} return find(document,'.dg-editor')?1:null})()`), 15000);
  check('edit command opens the diagram-editor panel', Boolean(editor));
  const banner = await ev(`(()=>{${SHADOW_FIND} const b=find(document,'.dg-consent');return b?getComputedStyle(b).display:'missing'})()`);
  check('consent banner is not shown once consent is stored', banner === 'none', `display: ${banner}`);

  // --- Duplicate semantics: best effort via the line context menu --------------------
  let duplicated = false;
  try {
    await ev(`window.__dg.ui.setActivePanel(window.__dg.ui.getPanels().find(p=>p.getActiveRecord()?.guid===window.__rec))`);
    await sleep(900);
    const pos = await ev(`(()=>{const e=[...document.querySelectorAll('[class*=listitem-artifact]')].pop();if(!e)return null;const r=e.getBoundingClientRect();return [r.x+60,r.y+r.height/2]})()`);
    if (pos) {
      await t.cdp.Input.dispatchMouseEvent({ type: 'mouseMoved', x: pos[0], y: pos[1] });
      await t.cdp.Input.dispatchMouseEvent({ type: 'mousePressed', x: pos[0], y: pos[1], button: 'right', clickCount: 1 });
      await t.cdp.Input.dispatchMouseEvent({ type: 'mouseReleased', x: pos[0], y: pos[1], button: 'right', clickCount: 1 });
      await sleep(900);
      const menu = await ev(`(()=>{const e=[...document.querySelectorAll('div,span,li')].filter(e=>e.offsetParent&&/duplicate/i.test(e.textContent.trim())&&e.textContent.trim().length<30).pop();if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
      if (menu) { await t.click(...menu); await sleep(1500); duplicated = true; }
    }
  } catch { /* menu discovery is best effort */ }
  if (duplicated) {
    const dup = JSON.parse(await ev(`(async()=>{const p=window.__dg;const rec=p.data.getRecord(window.__rec);
     const all=await rec.getLineItems(false);const arts=all.filter(i=>i.type==='artifact');
     const tagged=arts.filter(i=>i.props&&i.props['dg-src']);
     return JSON.stringify({arts:arts.length,tagged:tagged.length})})()`));
    check('duplicated artifact carries no dg-src', dup.arts >= 3 && dup.tagged === 1, JSON.stringify(dup));
  } else {
    skip('duplicated artifact drops dg-src', 'no Duplicate entry in the line context menu; research t12-artifact.txt recorded copied keys []');
  }
} catch (err) {
  check('app test run', false, err.message);
} finally {
  // --- Cleanup ---------------------------------------------------------------------
  try {
    await ev(`(async()=>{const p=window.__dg;if(!p)return 'no handle';
     const before=${JSON.stringify([...panelsBeforeIds])};
     for(const panel of p.ui.getPanels()){if(!before.includes(panel.getId())){try{p.ui.closePanel(panel)}catch{}}}
     if(window.__rec){const rec=p.data.getRecord(window.__rec);if(rec.getName().startsWith('DG app test'))await rec.trash();}
     return 'cleaned'})()`);
  } catch (e) { console.log('cleanup:', e.message); }
  try {
    const scratch = await ev(`(async()=>{const p=window.__dg;if(!p)return null;
     const col=(await p.data.getAllCollections()).find(c=>c.getName()==='Notes');
     return (await col.getAllRecords()).filter(r=>r.getName().startsWith('DG app test')).length})()`);
    check('no scratch pages left behind', scratch === 0, `${scratch} left`);
  } catch (e) { check('no scratch pages left behind', false, e.message); }
  try {
    if (hadConsent === null) await ev(`localStorage.removeItem('dg-consent:https://kroki.io')`);
  } catch (e) { console.log('cleanup:', e.message); }
  try {
    // A reload drops the never-saved draft and its running instance; the
    // pause lets the page trash sync first.
    await sleep(3000);
    await t.cdp.Page.reload();
    await sleep(10000);
    await palette('Plugins');
    const leftover = await ev(`document.body.innerText.includes('DG app test') || document.body.innerText.includes('DG smoke')`);
    check('no plugin drafts left behind', !leftover);
  } catch { /* panel state unknown */ }
  await t.cdp.close();
}

const failed = results.filter((r) => r.ok === false);
console.log(`\n${results.filter((r) => r.ok === true).length} passed, ${failed.length} failed, ${results.filter((r) => r.ok === null).length} skipped`);
process.exit(failed.length > 0 ? 1 : 0);