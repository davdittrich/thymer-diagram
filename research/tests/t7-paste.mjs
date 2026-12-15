import { attach } from '../../test/cdp.mjs'; import { execFileSync, spawnSync } from 'node:child_process';
const t = await attach(); const sleep = ms => new Promise(r => setTimeout(r, ms)); const ev = x => t.evaluate(x);
const PASTE = ['stateDiagram-v2', '    [*] --> Still', '# hash line', '- dash line', '* star line', '> quote line', '1. numbered', '[] box', '**bold** _u_ `c`', 'A -->|x| B', '@someone #tag tomorrow 3pm', 'https://example.com/a?b=1', '', '  two spaces', '\ttab', '        eight', 'x -> y ... -- (c) "q"', 'end'].join('\n');
await ev(`(async()=>{const p=window.__dg; window.__h={data:p.data,ui:p.ui,ws:p.getWorkspaceGuid()};
 const col=(await p.data.getAllCollections()).find(c=>c.getName()==='Notes'); window.__h.rec=col.createRecord('DG scratch paste'); await new Promise(r=>setTimeout(r,1500));
 const rec=p.data.getRecord(window.__h.rec); const F=String.fromCharCode(96).repeat(3); await rec.insertFromMarkdown(F+'python\\nSEED\\n'+F,null,null); await new Promise(r=>setTimeout(r,800));
 window.__h.block=(await rec.getLineItems(false))[0].guid;
 p.ui.getActivePanel().navigateTo({type:'edit_panel',rootId:window.__h.rec,subId:null,workspaceGuid:window.__h.ws})})()`);
await sleep(2500);
const pos = await ev(`(()=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n,hit=null;while((n=w.nextNode()))if(n.textContent.trim()==='SEED'&&n.parentElement.offsetParent)hit=n;if(!hit)return null;const r=document.createRange();r.selectNodeContents(hit);const c=r.getBoundingClientRect();return [c.right-1,c.y+c.height/2]})()`);
if (!pos) throw new Error('SEED not visible');
await t.click(...pos); await sleep(500);
const key = async (k, code, vk, extra = {}) => { await t.cdp.Input.dispatchKeyEvent({ type: extra.text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, ...extra }); await t.cdp.Input.dispatchKeyEvent({ type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: extra.modifiers || 0 }); await sleep(150); };
await key('End', 'End', 35); await key('Enter', 'Enter', 13, { text: '\r' }); await sleep(300);
console.log('focus', await ev(`document.activeElement.tagName+' title='+document.title`));
const dump = () => ev(`(async()=>{const h=window.__h;const items=await h.data.getRecord(h.rec).getLineItems(false);const by=new Map(items.map(i=>[i.guid,i]));return items.map(x=>{let d=0,y=x;while(y.parent_guid&&by.has(y.parent_guid)){d++;y=by.get(y.parent_guid)}return d+' '+x.type+' '+JSON.stringify(x.segments.map(s=>typeof s.text==='string'?s.text:'{'+s.type+'}').join(''))}).join('\\n')})()`);
const saved = spawnSync('xclip', ['-selection', 'clipboard', '-o']);
const setClip = s => execFileSync('xclip', ['-selection', 'clipboard', '-i'], { input: s, stdio: ['pipe', 'ignore', 'ignore'] });
try {
  setClip(PASTE); await sleep(300);
  await key('v', 'KeyV', 86, { modifiers: 2, commands: ['paste'] }); await sleep(3000);
  console.log('--- after paste\n' + await dump());
} finally { if (saved.status === 0) setClip(saved.stdout); console.log('clipboard restored', saved.status === 0 && spawnSync('xclip', ['-selection', 'clipboard', '-o']).stdout.equals(saved.stdout)); }
// does undo give typed text back?
await key('Enter', 'Enter', 13, { text: '\r' });
for (const ch of '# undo me') { await t.cdp.Input.dispatchKeyEvent({ type: 'keyDown', key: ch, text: ch }); await t.cdp.Input.dispatchKeyEvent({ type: 'keyUp', key: ch }); await sleep(40); }
await sleep(1500); console.log('--- typed\n' + (await dump()).split('\n').filter(l => l.includes('undo')).join('\n'));
await key('z', 'KeyZ', 90, { modifiers: 2 }); await sleep(1500);
console.log('--- after one undo\n' + (await dump()).split('\n').filter(l => l.includes('undo')).join('\n'));
await t.cdp.close();
