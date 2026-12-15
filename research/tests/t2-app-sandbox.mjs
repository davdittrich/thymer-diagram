import { attach } from '../../test/cdp.mjs'; import fs from 'node:fs';
const src = fs.readFileSync('../harness/sandbox.cjs','utf8');
const grab = (name) => { const a = src.indexOf(`const ${name}=`); const q = src[a + `const ${name}=`.length]; const s = a + `const ${name}=`.length; let i = s + 1; while (!(src[i] === q && src[i-1] !== '\\')) i++; return (0, eval)(src.slice(s, i + 1)); };
const RASTER = grab('RASTER'), HOST = grab('HOST'), CSP = grab('CSP');
const C = 'https://cdn.jsdelivr.net/npm/';
const E = {
  viz: { esm: '@viz-js/viz@3.32.0/dist/viz.js', init: `const v=await window.__m.instance();window.render=async s=>v.renderString(s,{format:'svg'})`, src: 'digraph{a->b}' },
  mermaid: { js: ['mermaid@12.4.1/dist/mermaid.min.js'], init: `mermaid.initialize({startOnLoad:false,securityLevel:'strict',htmlLabels:false,flowchart:{htmlLabels:false}});window.render=async s=>(await mermaid.render('m1',s)).svg`, src: 'flowchart TD\n A-->B' },
  d2: { esm: '@d2lang/d2@0.4.0/dist/browser/index.js', worker: '@d2lang/d2@0.4.0/dist/browser/worker.js', init: `const d=new window.__m.D2({workerURL:window.__workerURL});window.render=async s=>{const r=await d.compile(s);return await d.render(r.diagram,r.renderOptions)}`, src: 'a -> b' },
  mathjax: { js: ['@mathjax/mathjax-tex-font@4.1.3/tex-mml-svg-mathjax-tex.js'], pre: 'window.MathJax={startup:{typeset:false}}', init: `await MathJax.startup.promise;window.render=async s=>MathJax.tex2svg(s).querySelector('svg').outerHTML`, src: 'x^2' },
  nomnoml: { js: ['graphre@0.1.3/dist/graphre.js', 'nomnoml@1.7.0/dist/nomnoml.js'], init: `window.render=async s=>nomnoml.renderSvg(s)`, src: '[A]->[B]' },
  pikchr: { js: ['pikchr-js@0.1.4/pikchr.js'], init: `const p=await loadPikchr();window.render=async s=>p.render(s).svg`, src: 'box "A"' },
};
const t = await attach();
const doc = `<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="${CSP}"><body><script>${RASTER}\n${HOST}<\/script>`;
for (const [k, l] of Object.entries(E)) {
  const out = await t.evaluate(`(async()=>{
    const C=${JSON.stringify(C)}, l=${JSON.stringify(l)}; const get=async p=>(await fetch(C+p)).text();
    const f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts');f.style.cssText='position:fixed;left:0;top:0;width:1200px;height:800px;opacity:0;pointer-events:none;z-index:-1';f.srcdoc=${JSON.stringify(doc)};document.body.append(f);await new Promise(r=>f.onload=r);
    let n=0;const call=m=>new Promise((ok,no)=>{const id=++n;const to=setTimeout(()=>{removeEventListener('message',h);no(new Error('timeout'))},40000);const h=e=>{if(e.source!==f.contentWindow||e.data.id!==id)return;clearTimeout(to);removeEventListener('message',h);e.data.err?no(new Error(e.data.err)):ok(e.data)};addEventListener('message',h);f.contentWindow.postMessage({id,...m},'*')});
    try{
      let pre=l.pre||''; if(l.worker){const t=await get(l.worker);const data=await new Promise(r=>{const fr=new FileReader();fr.onload=()=>r(fr.result);fr.readAsDataURL(new Blob([t],{type:'text/javascript'}))});pre='window.__workerURL='+JSON.stringify(data)}
      const t0=performance.now();
      await call({op:'load',pre,js:await Promise.all((l.js||[]).map(get)),esm:l.esm?await get(l.esm):'',init:l.init});
      const t1=performance.now(); const r=await call({op:'render',src:l.src});
      const esc=(await call({op:'escape'})).out;
      return {ok:true,loadMs:Math.round(t1-t0),renderMs:r.rms,pngMs:r.pms,png:r.w+'x'+r.h,esc};
    }catch(e){return {ok:false,err:String(e.message||e).slice(0,160)}}finally{f.remove()}
  })()`);
  console.log(k, JSON.stringify(out));
}
await t.cdp.close();
