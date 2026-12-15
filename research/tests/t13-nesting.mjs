// Spike tdg-snv.115: can a code block sit under an artifact line (or both under a title line),
// folded by default? Usage: node research/tests/t13-nesting.mjs <shot-dir> [cleanup]
import { attach } from '../../test/cdp.mjs'; import fs from 'node:fs';
const shots = process.argv[2]; const cleanupOnly = process.argv[3] === 'cleanup';
fs.mkdirSync(shots, { recursive: true });
const t = await attach(); const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const ev = (x) => t.evaluate(x);
const click = async (label) => { const p = await ev(`(()=>{const e=[...document.querySelectorAll('button,[role=button],div,span,a,li')].filter(e=>e.offsetParent&&e.textContent.trim()===${JSON.stringify(label)}).pop();if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`); if (!p) throw new Error('not found ' + label); await t.click(...p); await sleep(900); };
const key = async (k, code, vk, mod = 0, text) => { await t.cdp.Input.dispatchKeyEvent({ type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod, ...(text ? { text } : {}) }); await t.cdp.Input.dispatchKeyEvent({ type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); await sleep(700); };
const plugins = async () => { await key('p', 'KeyP', 80, 2); for (const ch of 'Plugins') await t.cdp.Input.dispatchKeyEvent({ type: 'char', text: ch }); await sleep(600); await key('Enter', 'Enter', 13, 0, '\r'); await sleep(800); };
const shot = async (f) => fs.writeFileSync(`${shots}/${f}`, Buffer.from((await t.cdp.Page.captureScreenshot({ format: 'png' })).data, 'base64'));
const conf = JSON.stringify({ name: 'DG probe', icon: 'ti-puzzle', description: 'temporary test draft' }, null, 2);
const code = 'class Plugin extends AppPlugin { onLoad() { window.__dg = this; } }';
const paste = () => ev(`(()=>{const find=(r,s)=>{for(const e of r.querySelectorAll('*')){if(e.matches(s))return e;if(e.shadowRoot){const x=find(e.shadowRoot,s);if(x)return x}}return null};for(const [k,text] of [['conf',${JSON.stringify(conf)}],['code',${JSON.stringify(code)}]]){const b=find(document,'.id--body-'+k);if(!b)continue;const ed=find(b,'.modal-cm-editor')||b;const c=find(ed.shadowRoot||ed,'.cm-content');if(!c)continue;const tile=c.cmTile||c.cmView;const v=tile&&(tile.view||tile.root&&tile.root.view);if(v)v.dispatch({changes:{from:0,to:v.state.doc.length,insert:text}})}})()`);

const dump = () => ev(`JSON.stringify([...document.querySelectorAll('[class*=listitem]')].filter(e=>e.getBoundingClientRect().x>250).map(e=>({c:String(e.className).replace(/\\s+/g,' ').slice(0,90),t:(e.textContent||'').trim().slice(0,28),h:Math.round(e.getBoundingClientRect().height),vis:!!e.offsetParent})))`);

if (!cleanupOnly) {
  await plugins(); await click('Add plugin'); await click('Create a plugin'); await sleep(1500); await paste(); await click('Custom Code'); await paste(); await click('Preview'); await sleep(2000);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="60"><rect x="2" y="2" width="236" height="56" fill="#9cf" stroke="#000"/><text x="12" y="36" font-size="18">PICTURE</text></svg>';
  const build = `(async()=>{const p=window.__dg;const ws=p.getWorkspaceGuid();const col=(await p.data.getAllCollections()).find(c=>c.getName()==='Notes');
    const guid=col.createRecord('DG probe nesting');await new Promise(r=>setTimeout(r,1500));const rec=p.data.getRecord(guid);
    window.__h={p,rec,guid,ws};const out={};const wait=()=>new Promise(r=>setTimeout(r,600));
    const html='<!doctype html><body style="margin:0">'+${JSON.stringify(svg)};
    const lines=async(blk,tx)=>{let prev=null;for(const s of tx){prev=await rec.createLineItem(blk,prev,'text',[{type:'text',text:s}],null)}};
    // Layout A: code block as child of the artifact line.
    try{const head=await rec.createLineItem(null,null,'text',[{type:'text',text:'A artifact parent'}],null);
      const art=await rec.createArtifact(null,head,{title:'mermaid',html});out.A_art=!!art;
      const blk=art&&await rec.createLineItem(art,null,'block',null,null);out.A_blk=!!blk;if(blk){await blk.setHighlightLanguage('plaintext');await lines(blk,['mermaid-A','graph LR','  A --> B'])}
    }catch(e){out.A_err=String(e&&e.message||e)}
    await wait();
    // Layout B: title line holds the artifact and the block.
    try{const title=await rec.createLineItem(null,null,'text',[{type:'text',text:'B title parent'}],null);
      const art=await rec.createArtifact(title,null,{title:'mermaid',html});out.B_art=!!art;
      const blk=await rec.createLineItem(title,art,'block',null,null);out.B_blk=!!blk;if(blk){await blk.setHighlightLanguage('plaintext');await lines(blk,['mermaid-B','graph LR','  A --> B'])}
    }catch(e){out.B_err=String(e&&e.message||e)}
    await wait();
    // Layout C: artifact as child of the code block.
    try{const blk=await rec.createLineItem(null,null,'block',null,null);out.C_blk=!!blk;if(blk){await blk.setHighlightLanguage('plaintext');await lines(blk,['mermaid-C','graph LR','  A --> B']);
      const art=await rec.createArtifact(blk,null,{title:'mermaid',html});out.C_art=!!art}
    }catch(e){out.C_err=String(e&&e.message||e)}
    await wait();
    const items=await rec.getLineItems(false);out.tree=items.map(i=>[i.type,i.parent_guid?items.findIndex(x=>x.guid===i.parent_guid):-1,(i.segments||[]).map(s=>s.text).join('').slice(0,20)]);
    p.ui.getActivePanel().navigateTo({type:'edit_panel',rootId:guid,subId:null,workspaceGuid:ws});return JSON.stringify(out)})()`;
  console.log('build', await ev(build));
  await sleep(5000);
  console.log('dom', await dump()); await shot('nest1.png');
}

if (cleanupOnly) {
  console.log('cleanup', await ev(`(async()=>{const h=window.__h;if(!h)return 'no handle';const items=await h.rec.getLineItems(false);let n=0;for(const i of [...items].reverse()){if(await i.delete())n++}await h.rec.trash();return 'deleted '+n})()`));
}
await t.cdp.close();
