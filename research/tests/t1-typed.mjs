import { attach } from '../../test/cdp.mjs'; import fs from 'node:fs';
const t = await attach(); const sleep = ms => new Promise(r => setTimeout(r, ms));
const ev = x => t.evaluate(x);
// keep handles: the unsaved draft is unloaded when the panel leaves its editor
const setup = await ev(`(async()=>{const p=window.__dg; window.__h={data:p.data,ui:p.ui,ws:p.getWorkspaceGuid()};
  const col=(await p.data.getAllCollections()).find(c=>c.getName()==='Notes');
  const g=col.createRecord('DG scratch code'); window.__h.rec=g; await new Promise(r=>setTimeout(r,1500));
  const rec=p.data.getRecord(g); await rec.insertFromMarkdown('\`\`\`python\\nseed\\n\`\`\`',null,null); await new Promise(r=>setTimeout(r,1200));
  const it=await rec.getLineItems(false); window.__h.block=it[0].guid;
  return {type:it[0].type, lang:it[0].getHighlightLanguage(), style:it[0].getBlockStyle(), props:it[0].props}})()`);
console.log('block', JSON.stringify(setup));
// T3: SVG in an image line
const svg = (color, w) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="60" viewBox="0 0 ${w} 60"><rect width="${w}" height="60" fill="${color}"/><text x="10" y="35" font-family="sans-serif" font-size="16">DG test</text></svg>`;
const put = (color, w) => `(async()=>{const h=window.__h; const rec=h.data.getRecord(h.rec);
  const blob=await h.data.uploadBlob(new File([${JSON.stringify(svg(color, w))}],'dg.svg',{type:'image/svg+xml'})); if(!blob) return 'uploadBlob null';
  const items=await rec.getLineItems(false); let line=items.find(i=>i.type==='image');
  if(!line) line=await rec.createLineItem(null, items.find(i=>i.guid===h.block), 'image', null, null);
  const ok=await line.setBlob(blob); await new Promise(r=>setTimeout(r,500)); return {ok, lines:(await rec.getLineItems(false)).filter(i=>i.type==='image').length}})()`;
const probeImg = `[...document.querySelectorAll('img')].filter(i=>i.offsetParent&&i.naturalHeight===60).map(i=>[i.naturalWidth,i.naturalHeight,Math.round(i.width),i.src.slice(0,30)])`;
console.log('put1', JSON.stringify(await ev(put('#9cf', 200))));
await ev(`window.__h.ui.getActivePanel().navigateTo({type:'edit_panel',rootId:window.__h.rec,subId:null,workspaceGuid:window.__h.ws})`);
await sleep(2500);
console.log('img1', JSON.stringify(await ev(probeImg)));
console.log('put2 (replace in place)', JSON.stringify(await ev(put('#fc9', 320))));
await sleep(2000);
console.log('img2', JSON.stringify(await ev(probeImg)));
// T1c: type inside a block that has a code language
const pos = await ev(`(()=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n,hit=null;while((n=w.nextNode()))if(n.textContent.trim()==='seed'&&n.parentElement.offsetParent)hit=n;if(!hit)return null;const r=document.createRange();r.selectNodeContents(hit);const c=r.getBoundingClientRect();return [c.right-1,c.y+c.height/2]})()`);
if (!pos) console.log('seed not found'); else {
  await t.click(...pos); await sleep(300);
  const press = async (key, code, vk, text) => { await t.cdp.Input.dispatchKeyEvent({ type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) }); await t.cdp.Input.dispatchKeyEvent({ type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); await sleep(80); };
  await press('End', 'End', 35);
  const TYPED = ['[*] --> A', '# hash', '- dash', '* star', '> quote', '1. num', '[] box', '**b** _i_ `c` ', 'x... -- -> (c) "q"', '    four', '#tag today '];
  for (const line of TYPED) { await press('Enter', 'Enter', 13, '\r'); await sleep(150);
    for (const ch of line) { await t.cdp.Input.dispatchKeyEvent({ type: 'keyDown', key: ch, text: ch }); await t.cdp.Input.dispatchKeyEvent({ type: 'keyUp', key: ch }); await sleep(20); } await sleep(200); }
  await sleep(2500);
  const out = await ev(`(async()=>{const h=window.__h;const items=await h.data.getRecord(h.rec).getLineItems(false);return items.map(x=>[x.type,x.parent_guid===h.block?'in':'out',x.segments.map(s=>s.type==='text'?s.text:'{'+s.type+':'+(typeof s.text==='string'?s.text:JSON.stringify(s.text))+'}').join('')])})()`);
  console.log('typed', JSON.stringify(TYPED)); for (const l of out) console.log(JSON.stringify(l));
}
fs.writeFileSync('s.png', Buffer.from((await t.cdp.Page.captureScreenshot({ format: 'png' })).data, 'base64'));
await t.cdp.close();
