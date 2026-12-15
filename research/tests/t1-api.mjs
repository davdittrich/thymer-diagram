import { attach } from '../../test/cdp.mjs';
const t = await attach();
// Awkward source: every character class that Thymer autoformat or Markdown could rewrite.
const SRC = ['mermaid','stateDiagram-v2','    [*] --> Still','    Still --> [*]','# hash line','- dash line','* star line','> quote line','1. numbered line','[] task line','**bold** _under_ `tick`','A -->|x| B@{ shape: rect }','url https://example.com/a?b=1&c=2','#tag @someone today tomorrow 3pm','x = a*b*c; <br/> & "quotes" \'single\'','\\int_0^1 x^2 \\\\ \\frac{a}{b} $y$','',"  two-space indent",'\ttab indent','a  double  space   ','end'];
console.log(await t.evaluate(`(async()=>{
  const p=window.__dg; const cols=await p.data.getAllCollections(); const col=cols.find(c=>c.getName()==='Notes');
  if(!col) return {err:'no Notes collection', names:cols.length};
  const guid=col.createRecord('DG scratch api'); window.__dgRec=guid; await new Promise(r=>setTimeout(r,1500));
  const rec=p.data.getRecord(guid); if(!rec) return {err:'no record', guid};
  const ok=await rec.insertFromMarkdown('\`\`\`\\n'+${JSON.stringify(SRC.join('\n'))}+'\\n\`\`\`', null, null); await new Promise(r=>setTimeout(r,1500));
  const items=await rec.getLineItems(false);
  const byId=new Map(items.map(i=>[i.guid,i]));
  const depth=i=>{let d=0,x=i;while(x.parent_guid&&byId.has(x.parent_guid)){d++;x=byId.get(x.parent_guid)}return d};
  return {ok, lines: items.map(i=>[depth(i), i.type, i.segments.map(s=>[s.type, typeof s.text==='string'?s.text:JSON.stringify(s.text)])])};
})()`).then(r => r.lines ? 'ok=' + r.ok + '\n' + r.lines.map(([d, ty, s]) => d + ' ' + ty + ' ' + JSON.stringify(s)).join('\n') : JSON.stringify(r)));
await t.cdp.close();
