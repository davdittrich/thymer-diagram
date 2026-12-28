// End-to-end verification inside the Thymer desktop app over CDP (port 9222).
// Loads dist/plugin.js as an unsaved draft plugin, drives both commands through
// the command palette on a scratch page, and checks the SDK invariants the
// design depends on. Never calls window.refreshPlugin. Cleans up after itself.
//
// Usage: node test/app.mjs  (desktop app started with --remote-debugging-port=9222)
//
// Hard prerequisites this script enforces instead of guessing around:
//   * no plugin editor may be open at startup (it aborts and touches nothing,
//     so unsaved edits are never discarded);
//   * a minimal draft must load before the real bundle is tried, so a broken
//     harness never masquerades as a broken plugin.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { attach } from './cdp.mjs';

const t = await attach();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (x) => t.evaluate(x);

const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok: Boolean(ok), info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ` — ${info}` : ''}`);
};

// --- Scoped DOM helpers ------------------------------------------------------
// Every editor interaction is scoped to the single editor that owns
// .id--body-conf; a second editor fails the run instead of absorbing clicks.

const SHADOW_FIND = `const find=(r,s)=>{for(const e of r.querySelectorAll('*')){if(e.matches(s))return e;if(e.shadowRoot){const x=find(e.shadowRoot,s);if(x)return x}}return null};`;

const codeBodies = () => ev(`document.querySelectorAll('.id--body-code').length`);

// Clicks the last visible element matching the selector whose text is one of
// the labels; false when there is none.
const clickLast = async (selector, labels) => {
  const pos = await ev(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>e.offsetParent&&${JSON.stringify(labels)}.includes(e.textContent.trim())).pop();if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
  if (pos) await t.click(...pos);
  return Boolean(pos);
};

// The plugin editor is a panel (.is-code-editor), closed by its own Cancel
// button, labelled Discard Draft while a preview runs. Never click a bare "x":
// the app's window-close control is one.
const discardDraft = async () => {
  for (let i = 0; i < 12; i += 1) {
    // Either button is only shown on the Configuration tab.
    await ev(`document.querySelector('.is-code-editor .id--tab-conf')?.click()`);
    await sleep(300);
    if (!await clickLast('.is-code-editor button,.is-code-editor [role=button],.is-code-editor div,.is-code-editor span', ['Cancel', 'Discard Draft'])) break;
    await sleep(700);
  }
};

const clickText = async (label) => {
  if (!await clickLast('button,[role=button],div,span,a,li', [label])) throw new Error(`not found on screen: ${label}`);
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

// The single open plugin editor (throws when there are zero or several).
const oneEditor = async () => {
  const n = await codeBodies();
  if (n !== 1) throw new Error(`expected exactly one plugin editor, found ${n}`);
  return ev(`(()=>{${SHADOW_FIND}
   return find(document,'.id--body-conf')?'ok':'nofind'})()`);
};

const pasteDraft = (code, name) => {
  const confJson = JSON.stringify({ name, icon: 'ti-puzzle', description: 'temporary test draft' }, null, 2);
  return ev(`(()=>{${SHADOW_FIND}
   const editor=find(document,'.id--body-conf')?.parentElement;
   if(!editor)return 'no editor';
   const bodies=editor.querySelectorAll('.id--body-code');
   if(bodies.length!==1)return 'stray code bodies '+bodies.length;
   for(const [k,text] of [['conf',${JSON.stringify(confJson)}],['code',${JSON.stringify(code)}]]){
     const b=find(editor,'.id--body-'+k);if(!b)return 'missing '+k;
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

if (await codeBodies() !== 0) {
  console.error('FAIL  preflight: a plugin editor is open; save or close it in the app and rerun.');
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

// Markdown prefixes live in a second block: they are not valid diagram source.
const PREFIXED = ['# heading', '- item', '1. one', '> quote'];
const CONSENT_KEY = 'dg-consent:https://kroki.io';

let panelsBeforeIds = new Set();
// undefined until read, so cleanup leaves the key alone if the run stops early.
let priorConsent;

// Display of the panel's consent banner, or 'missing' while the panel is closed.
const bannerDisplay = () => ev(`(()=>{${SHADOW_FIND} const b=find(document,'.dg-consent');return b?getComputedStyle(b).display:'missing'})()`);
const closeTestPanels = (keep) => ev(`(()=>{const p=window.__dg;if(!p)return 0;const keep=${JSON.stringify(keep)};
  for(const panel of p.ui.getPanels()){if(!keep.includes(panel.getId()))p.ui.closePanel(panel)}return 1})()`);

try {
  // --- Load a minimal draft first to prove the harness -------------------------
  await palette('Plugins');
  await clickText('Add plugin');
  await clickText('Create a plugin');
  await sleep(1500);
  await oneEditor();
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
   window.__blk=blk.guid;
   const md=await rec.createLineItem(null,null,'block',null,null);window.__md=md.guid;
   prev=null;for(const line of ${JSON.stringify(PREFIXED)}){prev=await rec.createLineItem(md,prev,'text',[{type:'text',text:line}],null)}
   // Each null,null insert goes on top, so page order is the reverse of creation order.
   await rec.createLineItem(null,null,'text',[{type:'text',text:'BBB-order'}],null);
   await wait(500);
   await rec.createLineItem(null,null,'text',[{type:'text',text:'AAA-order'}],null);
   // A new panel: navigating the editor's panel away discards the preview.
   const sp=await p.ui.createPanel();
   sp.navigateTo({type:'edit_panel',rootId:window.__rec,subId:null,workspaceGuid:p.getWorkspaceGuid()});
   p.ui.setActivePanel(sp);
   await wait(1500);
   return 'ok'})()`);
  check('scratch page created', setup === 'ok');
  const scratchPanels = JSON.parse(await ev('JSON.stringify(window.__dg.ui.getPanels().map(p=>p.getId()))'));

  // --- Consent banner while consent is missing ----------------------------------
  priorConsent = await ev(`localStorage.getItem('${CONSENT_KEY}')`);
  await ev(`localStorage.removeItem('${CONSENT_KEY}')`);
  await palette('Edit diagrams');
  const asking = await poll(async () => { const d = await bannerDisplay(); return d === 'missing' ? null : d; });
  check('consent banner is shown while consent is missing', asking === 'flex', `display: ${asking}`);
  await closeTestPanels(scratchPanels);
  await ev(`window.__dg.ui.setActivePanel(window.__dg.ui.getPanels().find(p=>p.getActiveRecord()?.guid===window.__rec))`);
  await sleep(900);

  // Pre-seed consent so the draw command never needs a confirm dialog; cleanup
  // restores the prior value so the test never leaves a standing consent behind.
  await ev(`localStorage.setItem('${CONSENT_KEY}','1'); 'seeded'`);

  const invariants = JSON.parse(await ev(`(async()=>{const p=window.__dg;const rec=p.data.getRecord(window.__rec);
   const all=await rec.getLineItems(false);
   const read=async(guid)=>(await all.find(i=>i.guid===guid).getTreeContext()).descendants.map(c=>c.segments.map(s=>s.text).join(''));
   const lines=[await read(window.__blk),await read(window.__md)];
   const top=all.filter(i=>!i.parent_guid||i.parent_guid===rec.guid);
   const aaa=top.find(i=>i.segments?.[0]?.text==='AAA-order');const bbb=top.find(i=>i.segments?.[0]?.text==='BBB-order');
   return JSON.stringify({lines,order:!!(aaa&&bbb)&&top.indexOf(aaa)<top.indexOf(bbb)})})()`));
  check('createLineItem preserves leading spaces and markdown prefixes',
    JSON.stringify(invariants.lines) === JSON.stringify([SOURCE, PREFIXED]), JSON.stringify(invariants.lines));
  check('top-level getLineItems(false) keeps page order', invariants.order);

  // --- CORS from the Thymer origin ----------------------------------------------
  const cors = await ev(`(async()=>{try{const r=await fetch('https://kroki.io/mermaid/svg',{method:'POST',headers:{'Content-Type':'text/plain'},body:'flowchart TD\\n A-->B'});return JSON.stringify({status:r.status,ct:r.headers.get('content-type')})}catch(e){return 'ERR '+e.message}})()`);
  const corsInfo = typeof cors === 'string' ? cors : JSON.stringify(cors);
  check('browser CORS to kroki.io works from the Thymer origin',
    corsInfo.includes('200') && corsInfo.includes('svg'), corsInfo);

  // --- Draw command through the palette -----------------------------------------
  await palette('Draw diagrams');
  const drawn = await poll(async () => {
    const found = await ev(`(async()=>{const p=window.__dg;const rec=p.data.getRecord(window.__rec);
     const all=await rec.getLineItems(false);const art=all.find(i=>i.type==='artifact'&&i.props&&typeof i.props['dg-code']==='string');
     return art?JSON.stringify({hash:art.props['dg-hash'],code:art.props['dg-code']}):null})()`);
    return found ? JSON.parse(found) : null;
  }, 30000);
  check('draw command creates an artifact that holds the source', drawn !== null, drawn ? `dg-hash ${drawn.hash}` : 'no artifact appeared');
  check('artifact dg-hash matches the normalized source hash', drawn?.hash === EXPECTED_HASH, `${drawn?.hash} vs ${EXPECTED_HASH}`);
  check('artifact dg-code is the exact source', drawn?.code === SOURCE.join('\n'), JSON.stringify(drawn?.code));
  // The block is deleted after the artifact gets its source, and Thymer redraws the page later still.
  let afterDraw;
  await poll(async () => {
    afterDraw = JSON.parse(await ev(`(async()=>{const rec=window.__dg.data.getRecord(window.__rec);const all=await rec.getLineItems(false);
   return JSON.stringify({blockLeft:all.some(i=>i.guid===window.__blk),codeArtifacts:all.filter(i=>i.type==='artifact'&&typeof i.props?.['dg-code']==='string').length,
    sourceInPageText:document.body.innerText.includes('flowchart TD'),
    // Positive control: the probe must see a string that is on the page, or its absence proves nothing.
    knownInPageText:document.body.innerText.includes('AAA-order')})})()`));
    return !afterDraw.blockLeft && !afterDraw.sourceInPageText;
  });
  check('draw deleted the code block and left one artifact line', !afterDraw.blockLeft && afterDraw.codeArtifacts === 1, JSON.stringify(afterDraw));
  check('the page text probe sees a known page string (positive control)', afterDraw.knownInPageText, JSON.stringify(afterDraw));
  check('the source is not part of the page text', afterDraw.knownInPageText && !afterDraw.sourceInPageText);

  // --- Artifact line rendering: expand and measure -------------------------------
  const expanded = await poll(async () => {
    const probe = await ev(`(()=>{const item=[...document.querySelectorAll('[class*=listitem-artifact]')].pop();if(!item)return null;
     // The fold chevron sits left of the line; a click on the title opens the artifact.
     if(String(item.className).includes('folded')){item.scrollIntoView({block:'center'});const r=item.getBoundingClientRect();window.__expando=[r.x-17,r.y+r.height/2];return 'collapsed'}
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
    check('artifact iframe CSP denies by default', frame.csp?.includes("default-src 'none'"), String(frame.csp));
  } else {
    check('artifact iframe renders with height > 0', false, 'no expanded iframe found');
  }

  // --- A 0.1.0 pair (block plus tagged picture) converts without a Kroki request ---
  const legacyLines = ['dot', 'digraph{a->b}'];
  const legacyHash = createHash('sha256').update(legacyLines.join('\n')).digest('hex');
  const legacy = JSON.parse(await ev(`(async()=>{const p=window.__dg;const rec=p.data.getRecord(window.__rec);
   const blk=await rec.createLineItem(null,null,'block',null,null);let prev=null;
   for(const line of ${JSON.stringify(legacyLines)}){prev=await rec.createLineItem(blk,prev,'text',[{type:'text',text:line}],null)}
   const art=await rec.createArtifact(null,blk,{title:'dot',html:'<!doctype html><body>legacy</body>'});
   await art.setMetaProperties({'dg-src':blk.guid,'dg-hash':${JSON.stringify(legacyHash)}});
   window.__legacyBlk=blk.guid;window.__legacyArt=art.guid;window.__fetchCount=0;
   window.__realFetch=window.fetch;window.fetch=(...a)=>{window.__fetchCount+=1;return window.__realFetch(...a)};
   return JSON.stringify({ok:true})})()`));
  check('0.1.0 pair created', legacy.ok === true);
  await palette('Draw diagrams');
  const converted = await poll(async () => {
    const r = JSON.parse(await ev(`(async()=>{const rec=window.__dg.data.getRecord(window.__rec);const all=await rec.getLineItems(false);
     const art=all.find(i=>i.guid===window.__legacyArt);
     return JSON.stringify({blockLeft:all.some(i=>i.guid===window.__legacyBlk),code:art?.props?.['dg-code']??null,hash:art?.props?.['dg-hash']??null,fetches:window.__fetchCount})})()`));
    return r.code !== null && !r.blockLeft ? r : null;
  }, 30000);
  await ev('window.fetch=window.__realFetch; 1');
  check('draw converts a 0.1.0 pair and keeps its picture without a Kroki request',
    converted !== null && converted.code === legacyLines.join('\n') && converted.hash === legacyHash && converted.fetches === 0, JSON.stringify(converted));
  // The kept picture must be the original bytes, read back through the blob.
  const legacyHtml = await ev(`(async()=>{const rec=window.__dg.data.getRecord(window.__rec);
   const art=(await rec.getLineItems(false)).find(i=>i.guid===window.__legacyArt);
   const blob=await art?.getBlob();const bytes=blob?await blob.download():null;
   return bytes?new TextDecoder().decode(bytes):null})()`);
  check('the converted 0.1.0 artifact keeps its html unchanged', legacyHtml === '<!doctype html><body>legacy</body>', JSON.stringify(legacyHtml));
  // The plugin writes null to mark a picture outdated (dg-hash) and to drop dg-src.
  const nulled = JSON.parse(await ev(`(async()=>{const rec=window.__dg.data.getRecord(window.__rec);
   const art=(await rec.getLineItems(false)).find(i=>i.guid===window.__legacyArt);
   const ok=await art.setMetaProperties({'dg-hash':null});
   await new Promise(r=>setTimeout(r,1000));
   const fresh=(await rec.getLineItems(false)).find(i=>i.guid===window.__legacyArt);
   const props=fresh?.props??{};
   return JSON.stringify({ok,hasHash:'dg-hash' in props,value:props['dg-hash']??null,codeKept:typeof props['dg-code']==='string'})})()`));
  // The plugin treats a missing or null dg-hash as an outdated picture: the old hash must not survive a null write.
  check('setMetaProperties with a null value leaves no usable dg-hash on the real SDK',
    nulled.ok === true && nulled.value === null && nulled.codeKept === true, JSON.stringify(nulled));
  // Leave only the first diagram on the page: the panel opens the first line it finds.
  await ev(`(async()=>{const rec=window.__dg.data.getRecord(window.__rec);const art=(await rec.getLineItems(false)).find(i=>i.guid===window.__legacyArt);await art?.delete();return 1})()`);

  // --- Large artifact storage ------------------------------------------------------
  const big = JSON.parse(await ev(`(async()=>{const p=window.__dg;const rec=p.data.getRecord(window.__rec);
   const html='<!--'+'x'.repeat(600000)+'-->';
   const line=await rec.createArtifact(null,null,{title:'DG big',html});if(!line)return '{"filesize":null}';
   await new Promise(r=>setTimeout(r,1500));
   const fresh=(await rec.getLineItems(false)).find(i=>i.guid===line.guid);
   const blob=await fresh.getBlob();
   // Read the bytes back: filesize is metadata and would pass for a truncated file.
   return JSON.stringify({filesize:fresh.props?.filesize??null,bytes:(await blob?.download())?.byteLength??null})})()`));
  check('artifact stores >512 KiB of encoded HTML', big.bytes >= 512 * 1024, JSON.stringify(big));

  // --- Edit command opens the panel -------------------------------------------------
  await palette('Edit diagrams');
  const editor = await poll(() => ev(`(()=>{${SHADOW_FIND} return find(document,'.dg-editor')?1:null})()`), 15000);
  check('edit command opens the diagram-editor panel', Boolean(editor));
  const banner = await bannerDisplay();
  check('consent banner is not shown once consent is stored', banner === 'none', `display: ${banner}`);
  const box = await ev(`(()=>{${SHADOW_FIND} const b=find(document,'.dg-panel input');if(!b)return null;
   const was=b.checked;b.click();const now=b.checked;b.click();return JSON.stringify({type:b.type,was,now})})()`);
  check('auto-preview is a checkbox a click switches off', box === '{"type":"checkbox","was":true,"now":false}', String(box));
  const preview = await poll(() => ev(`(()=>{${SHADOW_FIND} return find(document,'img.dg-preview')?1:null})()`), 20000);
  check('the panel shows a preview after it opens', Boolean(preview));

  // --- Save from the panel redraws the existing picture ----------------------------
  const edited = [...SOURCE, '  B --> C[End]'].join('\n');
  const editedHash = createHash('sha256').update(edited).digest('hex');
  await ev(`(()=>{${SHADOW_FIND} const a=find(document,'.dg-editor');a.value=${JSON.stringify(edited)};a.dispatchEvent(new Event('input'));
   const panel=find(document,'.dg-panel');[...panel.querySelectorAll('button')].find(b=>b.textContent==='Save').click();return 1})()`);
  const saved = () => ev(`(async()=>{const p=window.__dg;const rec=p.data.getRecord(window.__rec);
   const arts=(await rec.getLineItems(false)).filter(i=>i.type==='artifact'&&typeof i.props?.['dg-code']==='string'&&i.props['dg-code'].startsWith('mermaid'));
   return JSON.stringify({count:arts.length,hash:arts[0]?.props['dg-hash']??null,code:arts[0]?.props['dg-code']??null,all:arts.map(a=>[a.guid.slice(0,6),a.props['dg-code'].length,String(a.props['dg-hash']).slice(0,6)])})})()`);
  const redrawn = await poll(async () => (JSON.parse(await saved()).hash === editedHash ? true : null), 30000);
  const after = await saved();
  const shown = await ev(`(()=>{${SHADOW_FIND} const e=find(document,'.dg-error')??find(document,'.dg-warn');return e&&!e.hidden?e.textContent:''})()`);
  check('panel Save updates the one existing picture, its source and its dg-hash',
    Boolean(redrawn) && JSON.parse(after).count === 1 && JSON.parse(after).code === edited && shown === '', `${after} error=${JSON.stringify(shown)}`);

  // --- A new diagram lands after the line the caret was in -----------------------------
  // A narrow window shows one panel at a time, which would hide the note: widen it for this step.
  await t.cdp.Emulation.setDeviceMetricsOverride({ width: 1800, height: 1000, deviceScaleFactor: 1, mobile: false });
  await sleep(1500);
  // Measured in one call per picture: a late auto-preview would replace the test picture.
  for (const [name, width] of [['wide', 1400], ['narrow', 180]]) {
    const layout = JSON.parse(await ev(`(async()=>{${SHADOW_FIND} const img=document.createElement('img');img.className='dg-preview';
     img.src='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="240"/>');await img.decode();
     find(document,'.dg-preview-box').replaceChildren(img);const w=(s)=>Math.round(find(document,s).getBoundingClientRect().width);
     return JSON.stringify({window:innerWidth,panel:w('.dg-panel'),editor:w('.dg-editor'),preview:w('.dg-preview')})})()`));
    check(`a ${name} picture leaves the source editor at least 40% of the panel`,
      layout.editor >= 0.4 * layout.panel && layout.preview > 0, JSON.stringify(layout));
  }
  const known = await ev(`(async()=>{const rec=window.__dg.data.getRecord(window.__rec);
   const items=await rec.getLineItems(false);let after=items.filter(i=>!i.parent_guid||i.parent_guid===rec.guid).pop();const guids=[];
   for(const text of ['CARET-A','CARET-B','CARET-C']){const l=await rec.createLineItem(null,after,'text',[{type:'text',text}],null);guids.push(l.guid);after=l}
   return JSON.stringify({guids,artifacts:items.filter(i=>i.type==='artifact').map(i=>i.guid)})})()`);
  const { guids: caretLines, artifacts: knownArts } = JSON.parse(known);
  await sleep(1000);
  const spot = await poll(() => ev(`(()=>{${SHADOW_FIND} const e=find(document,'.listitem[data-guid="${caretLines[1]}"]');if(!e)return null;
   e.scrollIntoView({block:'center'});const r=(e.querySelector('.line-div')||e).getBoundingClientRect();return JSON.stringify([r.x+20,r.y+r.height/2])})()`), 10000);
  check('the middle note line is on screen', Boolean(spot), String(spot));
  await t.click(...JSON.parse(spot));
  await sleep(500);
  await ev(`(()=>{${SHADOW_FIND} const panel=find(document,'.dg-panel');
   [...panel.querySelectorAll('button')].find(b=>b.textContent==='New diagram').click();return 1})()`);
  await sleep(500);
  await ev(`(()=>{${SHADOW_FIND} const panel=find(document,'.dg-panel');[...panel.querySelectorAll('button')].find(b=>b.textContent==='Save').click();return 1})()`);
  const placed = await poll(() => ev(`(async()=>{const rec=window.__dg.data.getRecord(window.__rec);
   const items=await rec.getLineItems(false);const at=items.findIndex(i=>i.type==='artifact'&&!${JSON.stringify(knownArts)}.includes(i.guid));
   if(at<0)return null;return JSON.stringify({before:items[at-1]?.guid,expected:${JSON.stringify(caretLines[1])}})})()`), 30000);
  check('a new diagram saved from the panel goes after the line with the caret', Boolean(placed) && JSON.parse(placed).before === caretLines[1], String(placed));
  await t.cdp.Emulation.clearDeviceMetricsOverride();
} catch (err) {
  check('app test run', false, err.message);
} finally {
  // --- Cleanup ---------------------------------------------------------------------
  try {
    await closeTestPanels([...panelsBeforeIds]);
    const left = await ev(`(async()=>{const p=window.__dg;if(!p)return null;let left=null;
     if(window.__rec){const rec=p.data.getRecord(window.__rec);if(rec.getName().startsWith('DG app test')){
       // The SDK has no permanent delete: empty the page, deepest lines first, so Trash keeps no test data.
       // A parent with children refuses deletion, so pass again until the leaves are gone.
       try{for(let pass=0;pass<4;pass++)for(const item of (await rec.getLineItems(false)).reverse())await item.delete().catch(()=>{});
         left=(await rec.getLineItems(false)).length;}
       finally{await rec.trash();}}}
     return left})()`);
    check('scratch page is emptied before it goes to Trash', left === 0, `${left} lines left`);
  } catch (e) { check('test panels and scratch page removed', false, e.message); }
  try {
    const scratch = await ev(`(async()=>{const p=window.__dg;if(!p)return null;
     const col=(await p.data.getAllCollections()).find(c=>c.getName()==='Notes');
     return (await col.getAllRecords()).filter(r=>r.getName().startsWith('DG app test')).length})()`);
    check('no scratch pages left behind', scratch === 0, `${scratch} left`);
  } catch (e) { check('no scratch pages left behind', false, e.message); }
  try {
    if (priorConsent === null) await ev(`localStorage.removeItem('${CONSENT_KEY}')`);
    else if (priorConsent !== undefined) await ev(`localStorage.setItem('${CONSENT_KEY}',${JSON.stringify(priorConsent)})`);
  } catch (e) { check('consent key restored', false, e.message); }
  try {
    await discardDraft();
    await palette('Plugins');
    const text = await ev('document.body.innerText');
    // 'Add plugin' proves the list is on screen before absence means anything.
    check('no plugin drafts left behind',
      await codeBodies() === 0 && text.includes('Add plugin') && !text.includes('DG app test') && !text.includes('DG smoke'));
  } catch (e) { check('no plugin drafts left behind', false, e.message); }
  await t.cdp.close();
}

const failed = results.filter((r) => r.ok === false);
console.log(`\n${results.filter((r) => r.ok === true).length} passed, ${failed.length} failed`);
process.exit(failed.length > 0 ? 1 : 0);