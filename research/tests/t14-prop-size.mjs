// Spike tdg-snv.116: can an artifact meta property hold the diagram source?
// Usage: node research/tests/t14-prop-size.mjs [cleanup]
import { attach } from '../../test/cdp.mjs';
const cleanupOnly = process.argv[2] === 'cleanup';
const t = await attach(); const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const ev = (x) => t.evaluate(x);
const click = async (label) => { const p = await ev(`(()=>{const e=[...document.querySelectorAll('button,[role=button],div,span,a,li')].filter(e=>e.offsetParent&&e.textContent.trim()===${JSON.stringify(label)}).pop();if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`); if (!p) throw new Error('not found ' + label); await t.click(...p); await sleep(900); };
const key = async (k, code, vk, mod = 0, text) => { await t.cdp.Input.dispatchKeyEvent({ type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod, ...(text ? { text } : {}) }); await t.cdp.Input.dispatchKeyEvent({ type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); await sleep(700); };
const plugins = async () => { await key('p', 'KeyP', 80, 2); for (const ch of 'Plugins') await t.cdp.Input.dispatchKeyEvent({ type: 'char', text: ch }); await sleep(600); await key('Enter', 'Enter', 13, 0, '\r'); await sleep(800); };
const conf = JSON.stringify({ name: 'DG probe', icon: 'ti-puzzle', description: 'temporary test draft' }, null, 2);
const code = 'class Plugin extends AppPlugin { onLoad() { window.__dg = this; } }';
const paste = () => ev(`(()=>{const find=(r,s)=>{for(const e of r.querySelectorAll('*')){if(e.matches(s))return e;if(e.shadowRoot){const x=find(e.shadowRoot,s);if(x)return x}}return null};for(const [k,text] of [['conf',${JSON.stringify(conf)}],['code',${JSON.stringify(code)}]]){const b=find(document,'.id--body-'+k);if(!b)continue;const ed=find(b,'.modal-cm-editor')||b;const c=find(ed.shadowRoot||ed,'.cm-content');if(!c)continue;const tile=c.cmTile||c.cmView;const v=tile&&(tile.view||tile.root&&tile.root.view);if(v)v.dispatch({changes:{from:0,to:v.state.doc.length,insert:text}})}})()`);

if (cleanupOnly) {
  console.log('cleanup', await ev(`(async()=>{const h=window.__h;if(!h)return 'no handle';const items=await h.rec.getLineItems(false);let n=0;for(const i of [...items].reverse()){if(await i.delete())n++}await h.rec.trash();return 'deleted '+n})()`));
} else {
  await plugins(); await click('Add plugin'); await click('Create a plugin'); await sleep(1500); await paste(); await click('Custom Code'); await paste(); await click('Preview'); await sleep(2000);
  const run = `(async()=>{const p=window.__dg;const col=(await p.data.getAllCollections()).find(c=>c.getName()==='Notes');
    const guid=col.createRecord('DG probe props');await new Promise(r=>setTimeout(r,1500));const rec=p.data.getRecord(guid);window.__h={p,rec,guid};
    const art=await rec.createArtifact(null,null,{title:'mermaid',html:'<!doctype html><body>probe</body>'});const out={created:!!art};
    const text=(n)=>'mermaid\\n'+('graph LR\\n  A[\\u00fc \\u4e2d "q" &amp; <b>] --> B\\n').repeat(Math.ceil(n/40)).slice(0,n);
    for(const n of [1000,100000,1000000,5000000]){const v=text(n);let ok;try{ok=await art.setMetaProperties({'dg-code':v,'dg-hash':'h'+n})}catch(e){ok='throw '+String(e&&e.message||e)}
      await new Promise(r=>setTimeout(r,800));const fresh=(await rec.getLineItems(false)).find(i=>i.guid===art.guid);const back=fresh&&fresh.props&&fresh.props['dg-code'];
      out['n'+n]={ok,len:back?back.length:null,same:back===v,hash:fresh&&fresh.props&&fresh.props['dg-hash']}}
    // after an update of the picture, are props kept?
    await art.updateArtifact({html:'<!doctype html><body>probe2</body>',title:'mermaid'});await new Promise(r=>setTimeout(r,800));
    const f2=(await rec.getLineItems(false)).find(i=>i.guid===art.guid);out.afterUpdate={hasCode:!!(f2.props&&f2.props['dg-code']),hash:f2.props&&f2.props['dg-hash']};
    // does the page text show the property anywhere?
    p.ui.getActivePanel().navigateTo({type:'edit_panel',rootId:guid,subId:null,workspaceGuid:p.getWorkspaceGuid()});
    return JSON.stringify(out)})()`;
  console.log('probe', await ev(run));
  await sleep(4000);
  console.log('page text has code marker', await ev(`document.body.innerText.includes('graph LR')`));
}
await t.cdp.close();
