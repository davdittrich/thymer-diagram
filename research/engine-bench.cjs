const path=require('path'),fs=require('fs'),http=require('http'),zlib=require('zlib');
const NM=path.resolve(__dirname,'../npm/node_modules');
const req=require('module').createRequire(NM+'/x.js');
const esbuild=req('esbuild'),puppeteer=req('puppeteer-core');
const OUT=path.resolve(__dirname,'out');
const flow='flowchart TD\n A[Start] --> B{Choice}\n B -->|yes| C[Do it]\n B -->|no| D[Skip]\n C --> E[End]\n D --> E';
const seq='sequenceDiagram\n Alice->>Bob: Hello\n loop every minute\n  Bob-->>Alice: Hi\n end\n Note right of Bob: thinks';
const gantt='gantt\n title Plan\n dateFormat YYYY-MM-DD\n section A\n Task one :a1, 2026-01-01, 30d\n Task two :after a1, 20d';
const dot='digraph G { a -> b; a -> c; b -> d; c -> d; d [shape=box]; subgraph cluster_0 { e -> f } d -> e }';
const d2='a -> b: hello\nb -> c\nc: {shape: cylinder}\nbox: { x -> y }';
const tex='\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}';
const merm={flow,seq,gantt};
const L={
 mermaid:{code:`import m from 'mermaid';m.initialize({startOnLoad:false,htmlLabels:false,flowchart:{htmlLabels:false}});let n=0;export default async s=>(await m.render('d'+(n++),s)).svg`,src:merm},
 'mermaid-tiny':{script:'@mermaid-js/tiny/dist/mermaid.tiny.js',code:`const m=window.mermaid;m.initialize({startOnLoad:false,htmlLabels:false,flowchart:{htmlLabels:false}});let n=0;export default async s=>(await m.render('d'+(n++),s)).svg`,src:merm},
 'beautiful-mermaid':{code:`import {renderMermaidSVGAsync as r} from 'beautiful-mermaid';export default async s=>await r(s)`,src:merm},
 merman:{raw:`import {initMerman,renderSvg} from '/nm/@mermanjs/web/dist/package-entries/full.js';await initMerman();export default async s=>renderSvg(s)`,src:merm},
 'hpcc-graphviz':{code:`import {Graphviz} from '@hpcc-js/wasm-graphviz';const g=await Graphviz.load();export default async s=>g.dot(s)`,src:{dot}},
 'viz-js':{code:`import {instance} from '@viz-js/viz';const v=await instance();export default async s=>v.renderString(s,{format:'svg'})`,src:{dot}},
 'd2-official':{code:`import {D2} from '@d2lang/d2';const d=new D2();export default async s=>{const r=await d.compile(s);return await d.render(r.diagram,r.renderOptions)}`,src:{d2}},
 'd2-rs':{raw:`import {D2} from '/nm/@d2-rs/wasm/src/index.js';const d=new D2();export default async s=>{const r=await d.compile(s);return await d.render(r.diagram,r.renderOptions)}`,src:{d2}},
 temml:{code:`import t from 'temml';export default async s=>'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80"><foreignObject width="300" height="80"><div xmlns="http://www.w3.org/1999/xhtml">'+t.renderToString(s,{displayMode:true,xml:true})+'</div></foreignObject></svg>'`,src:{tex}},
 'mathjax-svg':{script:'mathjax/tex-svg.js',code:`await window.MathJax.startup.promise;export default async s=>(await window.MathJax.tex2svgPromise(s)).querySelector('svg').outerHTML`,src:{tex}},
 nomnoml:{code:`import n from 'nomnoml';export default async s=>n.renderSvg(s)`,src:{nomnoml:'[A]->[B]\n[B]->[C]\n[<actor>U]-->[A]'}},
 pikchr:{code:`import l from 'pikchr-js';const p=await l();export default async s=>p.render(s).svg`,src:{pikchr:'box "A"; arrow; circle "B"; arrow; box "C"'}},
};
const TYPES={'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.html':'text/html','.json':'application/json'};
(async()=>{
 fs.rmSync(OUT,{recursive:true,force:true});fs.mkdirSync(OUT);
 for(const [k,l] of Object.entries(L)){
  const d=path.join(OUT,k);fs.mkdirSync(d);
  if(l.raw){fs.writeFileSync(d+'/entry.js',l.raw);continue}
  fs.writeFileSync(d+'/in.mjs',l.code);
  try{await esbuild.build({entryPoints:{entry:d+'/in.mjs'},bundle:true,minify:true,format:'esm',splitting:true,platform:'browser',outdir:d,nodePaths:[NM],logLevel:'silent',plugins:[{name:'nonode',setup(b){b.onResolve({filter:/^(node:.*|fs|path)$/},a=>({path:a.path,namespace:'empty'}));b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'module.exports={}'}))}}]});}catch(e){l.fail='bundle: '+e.message.slice(0,200)}
 }
 let log=[];
 const srv=http.createServer((q,r)=>{let u=decodeURIComponent(q.url.split('?')[0]);
  if(u==='/'){r.writeHead(200,{'content-type':'text/html'});return r.end('<!doctype html><body></body>')}
  const base=u.startsWith('/nm/')?NM:OUT,f=path.join(base,u.startsWith('/nm/')?u.slice(4):u);
  if(!f.startsWith(base)||!fs.existsSync(f)||!fs.statSync(f).isFile()){r.writeHead(404);return r.end()}
  const b=fs.readFileSync(f);log.push(f);r.writeHead(200,{'content-type':TYPES[path.extname(f)]||'application/octet-stream','cache-control':'no-store'});r.end(b)});
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+srv.address().port;
 const br=new Map(),size=f=>{if(!br.has(f))br.set(f,zlib.brotliCompressSync(fs.readFileSync(f),{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:9}}).length);return br.get(f)};
 const browser=await puppeteer.launch({executablePath:'/usr/bin/chromium',headless:true});
 for(const throttle of [1,4]) for(const [k,l] of Object.entries(L)) for(const [name,source] of Object.entries(l.src)){
  if(l.fail){console.log(k,l.fail);break}
  const page=await browser.newPage(),ext=[];
  await page.setRequestInterception(true);
  page.on('request',q=>{const u=q.url();if(u.startsWith(origin)||/^(data|blob):/.test(u))q.continue();else{ext.push(u.slice(0,80));q.abort()}});
  try{
   await page.goto(origin+'/');await page.emulateCPUThrottling(throttle);log=[];
   const res=await Promise.race([page.evaluate(async(k,script,source)=>{
     const t0=performance.now();
     if(script)await new Promise((ok,no)=>{const s=document.createElement('script');s.src='/nm/'+script;s.onload=ok;s.onerror=no;document.head.append(s)});
     const render=(await import('/'+k+'/entry.js')).default;
     let svg=await render(source);const cold=performance.now()-t0;
     const w=[];for(let i=0;i<5;i++){const t=performance.now();await render(source+'\n'.repeat(i+1));w.push(performance.now()-t)}w.sort((a,b)=>a-b);
     const img=new Image();img.src=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
     let ok;try{await img.decode();ok=img.naturalWidth+'x'+img.naturalHeight}catch{ok='FAIL'}
     return{cold:Math.round(cold),warm:Math.round(w[2]*10)/10,img:ok,fo:svg.includes('<foreignObject'),svgB:svg.length}
   },k,l.script||null,source),new Promise((_,no)=>setTimeout(()=>no(new Error('timeout 60s')),60000))]);
   const files=[...new Set(log)];
   console.log(`cpu/${throttle} ${k} ${name} cold=${res.cold}ms warm=${res.warm}ms img=${res.img} fo=${res.fo} svg=${res.svgB}B load_br=${Math.round(files.reduce((a,f)=>a+size(f),0)/1024)}KiB${ext.length?' EXTERNAL='+ext[0]:''}`);
  }catch(e){console.log(`cpu/${throttle} ${k} ${name} ERROR ${String(e.message).split('\n')[0].slice(0,180)}${ext.length?' EXTERNAL='+ext[0]:''}`)}
  await page.close();
 }
 await browser.close();srv.close();
})();
