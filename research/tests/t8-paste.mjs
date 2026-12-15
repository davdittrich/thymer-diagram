import { attach } from '../../test/cdp.mjs'; import { execFileSync, spawnSync } from 'node:child_process';
const t = await attach(); const sleep = ms => new Promise(r => setTimeout(r, ms)); const ev = x => t.evaluate(x);
const PASTE = ['mindmap','  root((top))','    alpha','      deep one','      deep two','    beta','','  other','    four spaces','        jump eight'].join('\n');
await ev(`(async()=>{const h=window.__h;const rec=h.data.getRecord(h.rec);for(let n=0;n<4;n++){for(const i of (await rec.getLineItems(false)).reverse())await i.delete();await new Promise(r=>setTimeout(r,500))}
 const F=String.fromCharCode(96).repeat(3);await rec.insertFromMarkdown(F+'python\\nSEED\\n'+F,null,null);await new Promise(r=>setTimeout(r,1000))})()`);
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
console.log('--- tree order\n'+await ev(`(async()=>{const h=window.__h;const rec=h.data.getRecord(h.rec);const out=[];const top=(await rec.getLineItems(false)).filter(i=>i.parent_guid===null||i.parent_guid===rec.guid);
 const walk=async(i,d)=>{out.push('  '.repeat(d)+'['+i.type+'] '+JSON.stringify(i.segments.map(s=>typeof s.text==='string'?s.text:'{'+s.type+'}').join('')));for(const c of await i.getChildren())await walk(c,d+1)};
 for(const i of top)await walk(i,0);return out.join(String.fromCharCode(10))})()`));
await t.cdp.close();
