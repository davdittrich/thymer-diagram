import { attach } from '../../test/cdp.mjs';
const t = await attach(); const sleep = ms => new Promise(r => setTimeout(r, ms)); const ev = x => t.evaluate(x);
const clickText = async label => { const p = await ev(`(()=>{const e=[...document.querySelectorAll('button,[role=button],div,span,a,li')].filter(e=>e.offsetParent&&e.textContent.trim()===${JSON.stringify(label)}).pop();if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`); if (!p) throw new Error('not found ' + label); await t.click(...p); await sleep(900); };
const code = `class Plugin extends AppPlugin { onLoad() { window.__dg = this; this.ui.registerCustomPanelType('dg-probe', p => { p.getElement().innerHTML = '<textarea id="dg-ta" style="width:90%;height:300px"></textarea>'; }); } }`;
const conf = JSON.stringify({ name: 'DG probe', icon: 'ti-puzzle', description: 'temporary test draft' }, null, 2);
const paste = () => ev(`(()=>{const find=(r,s)=>{for(const e of r.querySelectorAll('*')){if(e.matches(s))return e;if(e.shadowRoot){const x=find(e.shadowRoot,s);if(x)return x}}return null};const out={};for(const [k,text] of [['conf',${JSON.stringify(conf)}],['code',${JSON.stringify(code)}]]){const b=find(document,'.id--body-'+k);if(!b)continue;const ed=find(b,'.modal-cm-editor')||b;const c=find(ed.shadowRoot||ed,'.cm-content');if(!c)continue;const tile=c.cmTile||c.cmView;const v=tile&&(tile.view||tile.root&&tile.root.view);if(!v)continue;v.dispatch({changes:{from:0,to:v.state.doc.length,insert:text}});out[k]=v.state.doc.length}return JSON.stringify(out)})()`);
await clickText('Add plugin'); await clickText('Create a plugin'); await sleep(1500);
console.log(await paste()); await clickText('Custom Code'); console.log(await paste()); await clickText('Preview'); await sleep(2000);
// 1) line-by-line write, edit, insert, delete
const SRC = ['mermaid', 'stateDiagram-v2', '    [*] --> Still', '# hash', '- dash', '* star', '> quote', '1. num', '[] box', '**b** _u_ `c`', '@someone #tag tomorrow 3pm', 'https://example.com/a?b=1', '', '\ttab', 'a  double  ', 'end'];
console.log(await ev(`(async()=>{const p=window.__dg;const SRC=${JSON.stringify(SRC)};const wait=()=>new Promise(r=>setTimeout(r,1200));
 const col=(await p.data.getAllCollections()).find(c=>c.getName()==='Notes');window.__rec=col.createRecord('DG scratch write');await wait();const rec=p.data.getRecord(window.__rec);
 const blk=await rec.createLineItem(null,null,'block',null,null);let prev=null;for(const l of SRC){prev=await rec.createLineItem(blk,prev,'text',[{type:'text',text:l}],null)}await wait();
 const read=async()=>{const all=await rec.getLineItems(false);const b=all.find(i=>i.guid===blk.guid);return {b,lines:(b.children||[]).map(c=>c.segments.map(s=>typeof s.text==='string'?s.text:'{'+s.type+'}').join('')),types:[...new Set((b.children||[]).map(c=>c.type+':'+c.segments.map(s=>s.type).join('+')))]}};
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);let r=await read();const out={created:same(r.lines,SRC),types:r.types,blockStyle:r.b.getBlockStyle(),diff:r.lines.filter((l,i)=>l!==SRC[i])};
 const kids=r.b.children;await kids[1].setSegments([{type:'text',text:'graph TD'}]);await rec.createLineItem(blk,kids[1],'text',[{type:'text',text:'  A --> B'}],null);await kids[2].delete();await wait();
 const want=[...SRC];want.splice(1,2,'graph TD','  A --> B');r=await read();out.edited=same(r.lines,want);if(!out.edited)out.got=r.lines.slice(0,5);
 const img=await rec.createLineItem(null,blk,'image',null,null);await img.setMetaProperty('dg-src',blk.guid);await wait();const i2=(await rec.getLineItems(false)).find(i=>i.guid===img.guid);out.meta=i2.props&&i2.props['dg-src']===blk.guid;return JSON.stringify(out)})()`));
// 2) typing in a plugin panel
await ev(`(async()=>{const p=window.__dg;const n=await p.ui.createPanel();window.__panel=n;n.navigateToCustomType('dg-probe')})()`); await sleep(1500);
const pos = await ev(`(()=>{const e=document.getElementById('dg-ta');if(!e)return null;const r=e.getBoundingClientRect();return [r.x+20,r.y+20]})()`);
if (!pos) console.log('panel textarea missing'); else {
  await t.click(...pos); await sleep(400);
  const focus = await ev(`document.activeElement&&document.activeElement.id`); console.log('focus', focus);
  if (focus === 'dg-ta') {
    const TYPED = ['# hash', '- dash', '* star', '> quote', '1. num', '[] box', '[*] --> A', '@bob tomorrow', '#tag ...', '  (c) -> "q"'];
    for (const [i, line] of TYPED.entries()) {
      if (i) { await t.cdp.Input.dispatchKeyEvent({ type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await t.cdp.Input.dispatchKeyEvent({ type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); }
      if (await ev(`document.activeElement&&document.activeElement.id`) !== 'dg-ta') { console.log('focus lost at line', i); break; }
      for (const ch of line) { await t.cdp.Input.dispatchKeyEvent({ type: 'keyDown', key: ch, text: ch }); await t.cdp.Input.dispatchKeyEvent({ type: 'keyUp', key: ch }); await sleep(15); }
    }
    await sleep(800); const v = await ev(`document.getElementById('dg-ta').value`); console.log('panel typing identical', v === TYPED.join('\n'), v === TYPED.join('\n') ? '' : JSON.stringify(v));
  }
}
console.log(await ev(`(async()=>{const p=window.__dg;if(window.__panel)p.ui.closePanel(window.__panel);const r=p.data.getRecord(window.__rec);const n=r.getName();if(n==='DG scratch write')r.trash();delete window.__dg;delete window.__rec;delete window.__panel;return 'cleaned '+n+' panels='+p.ui.getPanels().length})()`));
// leaving the editor discards the unsaved draft
await t.key('p', 'KeyP', 80, 2); await sleep(600); for (const ch of 'Plugins') await t.cdp.Input.dispatchKeyEvent({ type: 'char', text: ch }); await sleep(600);
await t.cdp.Input.dispatchKeyEvent({ type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await t.cdp.Input.dispatchKeyEvent({ type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await sleep(1500);
console.log(await ev(`JSON.stringify({title:document.title,draftCard:document.body.innerText.includes('DG probe'),control:document.body.innerText.includes('Backreferences')})`));
await t.cdp.close();
