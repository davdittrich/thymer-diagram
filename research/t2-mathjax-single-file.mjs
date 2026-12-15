import { attach } from '../test/cdp.mjs';
const t = await attach();
await t.cdp.Network.enable();
const C='https://cdn.jsdelivr.net/npm/';
const TEX=String.raw`\int_0^1 x^2\,dx + \mathbb{R} + \mathcal{L} + \mathfrak{g} + \sum_{n=1}^{\infty} \left(\frac{a}{b}\right) \text{für}`;
const files=[C+'@mathjax/mathjax-tex-font@4.1.3/tex-mml-svg-mathjax-tex.js'];
console.log(JSON.stringify(await t.evaluate(`(async()=>{
  const fr=document.createElement('iframe');fr.style.display='none';document.body.append(fr);const w=fr.contentWindow;
  try{
    const blobs=[];for(const u of ${JSON.stringify(files)}) blobs.push(w.URL.createObjectURL(new w.Blob([await (await fetch(u)).arrayBuffer()],{type:'text/javascript'})));
    const add=u=>new Promise((ok,no)=>{const s=w.document.createElement('script');s.src=u;s.onload=ok;s.onerror=()=>no(new Error('script'));w.document.head.append(s)});
    w.MathJax=w.eval('({startup:{typeset:false},options:{enableMenu:false,enableSpeech:false,enableBraille:false,enableEnrichment:false}})');
        await add(blobs[0]);
    const log=[];w.addEventListener('error',e=>log.push(e.message));w.addEventListener('unhandledrejection',e=>log.push(String(e.reason&&(e.reason.message||e.reason))));for(const m of ['error','warn','log'])w.console[m]=(...a)=>log.push(a.join(' ').slice(0,200));w.__log=log;const step=(p,n)=>Promise.race([p,new Promise((_,no)=>setTimeout(()=>no(new Error('timeout '+n+' '+log.slice(0,5).join(' | ')+' v='+(w.MathJax&&w.MathJax.version))),12000))]);
    await step(w.MathJax.startup.promise,'startup');
    const n=w.MathJax.tex2svg("\\int_0^1 x^2\\,dx + \\mathbb{R} + \\mathcal{L} + \\mathfrak{g} + \\sum_{n=1}^{\\infty} \\left(\\frac{a}{b}\\right)");
    const svg=n.querySelector('svg').outerHTML;
    return {ok:true,len:svg.length,paths:(svg.match(/<path/g)||[]).length,textEl:(svg.match(/<text/g)||[]).length,res:w.performance.getEntriesByType('resource').map(e=>e.name.slice(0,90))};
  }catch(e){return {ok:false,err:String(e.message||e).slice(0,300),res:w.performance.getEntriesByType('resource').map(e=>e.name.slice(0,90))}}finally{fr.remove()}
})()`)));
await t.cdp.close();
