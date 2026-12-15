import { attach } from '../../test/cdp.mjs'; import fs from 'node:fs';
const t = await attach(); const sleep = ms => new Promise(r => setTimeout(r, ms)); const ev = x => t.evaluate(x);
console.log(await ev(`(async()=>{const h=window.__h;const rec=h.data.getRecord(h.rec);
 const c=document.createElement('canvas');c.width=200;c.height=60;const g=c.getContext('2d');g.fillStyle='#9c9';g.fillRect(0,0,200,60);g.fillStyle='#000';g.font='16px sans-serif';g.fillText('PNG control',10,35);
 const png=await new Promise(r=>c.toBlob(r,'image/png'));
 const blob=await h.data.uploadBlob(new File([png],'dg.png',{type:'image/png'}));
 const line=await rec.createLineItem(null,null,'image',null,null);await line.setBlob(blob);await new Promise(r=>setTimeout(r,800));
 const out=[];for(const i of (await rec.getLineItems(false)).filter(i=>i.type==='image')){const b=await i.getBlob();out.push([i.props.filename,i.props.filesize,!!i.props.resizedfileguid,b&&Object.keys(b)])}
 return JSON.stringify(out)})()`));
// force a fresh editor render
await ev(`window.__h.ui.getActivePanel().navigateBack&&0`);
for (const type of ['rawKeyDown','keyUp']) await t.cdp.Input.dispatchKeyEvent({ type, key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, modifiers: 1 });
await sleep(1200);
await ev(`window.__h.ui.getActivePanel().navigateTo({type:'edit_panel',rootId:window.__h.rec,subId:null,workspaceGuid:window.__h.ws})`);
await sleep(4000);
console.log('media', JSON.stringify(await ev(`[...document.querySelectorAll('img,canvas,svg,object')].filter(e=>{const r=e.getBoundingClientRect();return r.width>60&&r.height>30&&r.x>290}).map(e=>[e.tagName,String(e.className.baseVal??e.className).slice(0,40),Math.round(e.getBoundingClientRect().width),Math.round(e.getBoundingClientRect().height),e.naturalWidth])`)));
fs.writeFileSync('s5.png', Buffer.from((await t.cdp.Page.captureScreenshot({ format: 'png' })).data, 'base64'));
await t.cdp.close();
