import { attach } from '../test/cdp.mjs';
const t = await attach();
await t.cdp.Network.enable();
const net = []; t.cdp.Network.requestWillBeSent(e => { if (!/^(data|blob):/.test(e.request.url)) net.push(e.request.url); });
const C = 'https://cdn.jsdelivr.net/npm/';
// inside the iframe: get source by SHA-checked cache, else CDN; load as blob URL
const lib = `
window.get = async (url, offline) => {
  const c = await caches.open('dg-probe'); let r = await c.match(url), hit = !!r;
  if (!r) { if (offline) throw new Error('not cached '+url); r = await fetch(url); if (!r.ok) throw new Error(r.status+' '+url); await c.put(url, r.clone()); }
  const b = await r.arrayBuffer();
  const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x=>x.toString(16).padStart(2,'0')).join('');
  return { hit, sha, bytes: b.byteLength, url: URL.createObjectURL(new Blob([b], {type:'text/javascript'})) };
};
window.script = u => new Promise((ok,no)=>{const s=document.createElement('script');s.src=u;s.onload=ok;s.onerror=()=>no(new Error('script load failed'));document.head.append(s)});
`;
const E = {
  viz:      { files:['@viz-js/viz@3.32.0/dist/viz.js'], run:`const m=await import(f[0]);const v=await m.instance();return v.renderString('digraph{a->b}',{format:'svg'})` },
  mermaid:  { files:['mermaid@12.4.1/dist/mermaid.min.js'], run:`await script(f[0]);mermaid.initialize({startOnLoad:false,securityLevel:'strict',htmlLabels:false,flowchart:{htmlLabels:false}});return (await mermaid.render('x1','flowchart TD\\n A-->B')).svg` },
  d2:       { files:['@d2lang/d2@0.4.0/dist/browser/index.js'], run:`const {D2}=await import(f[0]);const d=new D2();const r=await d.compile('a -> b');return await d.render(r.diagram,r.renderOptions)` },
  mathjax:  { files:['mathjax@4.1.3/tex-svg.js'], run:`window.MathJax={startup:{typeset:false}};await script(f[0]);await MathJax.startup.promise;return (await MathJax.tex2svgPromise('\\\\int_0^1 x^2\\\\,dx')).querySelector('svg').outerHTML` },
  nomnoml:  { files:['graphre@0.1.3/dist/graphre.js','nomnoml@1.7.0/dist/nomnoml.js'], run:`await script(f[0]);await script(f[1]);return nomnoml.renderSvg('[A]->[B]')` },
  pikchr:   { files:['pikchr-js@0.1.4/pikchr.js'], run:`await script(f[0]);const p=await loadPikchr();return p.render('box "A"; arrow; box "B"').svg` },
};
async function run(name, offline) {
  net.length = 0;
  const { files, run: body } = E[name];
  const out = await t.evaluate(`(async()=>{
    const fr=document.createElement('iframe');fr.style.display='none';document.body.append(fr);const w=fr.contentWindow;
    try{
      w.eval(${JSON.stringify(lib)});
      return await Promise.race([w.eval(${JSON.stringify(`(async()=>{
        const t0=performance.now(); const got=[]; for (const u of ${JSON.stringify(files.map(x => C + x))}) got.push(await get(u, ${offline}));
        const f=got.map(g=>g.url); const t1=performance.now();
        const svg=await (async()=>{${body}})();
        return {ok:/<svg/.test(svg),load:Math.round(t1-t0),render:Math.round(performance.now()-t1),hit:got.map(g=>g.hit),bytes:got.map(g=>g.bytes),sha:got.map(g=>g.sha.slice(0,16))};
      })()`)}), new Promise((_,no)=>setTimeout(()=>no(new Error('timeout 90s')),90000))]);
    } catch(e) { return {ok:false, err:String(e && e.message || e).slice(0,300)} } finally { fr.remove(); }
  })()`);
  console.log(name, offline ? 'OFFLINE' : 'online', JSON.stringify(out), 'net=' + JSON.stringify([...new Set(net)].map(u => u.replace(C, 'cdn:').slice(0, 90))));
}
await t.evaluate(`caches.delete('dg-probe')`);
for (const n of Object.keys(E)) await run(n, false);
await t.cdp.Network.setBlockedURLs({ urls: ['*cdn.jsdelivr.net*'] });
for (const n of Object.keys(E)) await run(n, true);
console.log('control: blocked fetch ->', await t.evaluate(`fetch('${C}graphre@0.1.3/package.json',{cache:'no-store'}).then(r=>'REACHED '+r.status,e=>'blocked')`));
await t.cdp.Network.setBlockedURLs({ urls: [] });
await t.evaluate(`caches.delete('dg-probe')`);
await t.cdp.close();
