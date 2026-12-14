// usage: node raster.cjs chromium|webkit [cpuThrottle]. Renders, rasterizes to PNG, then probes hostile inputs.
const path=require('path'),fs=require('fs'),http=require('http');
const NM=path.resolve(__dirname,'../npm/node_modules');
const pw=require(NM+'/playwright');
const which=process.argv[2]||'chromium',cpu=+(process.argv[3]||1);
const X='http://evil.invalid/';
const E={
 mermaid:{js:['mermaid/dist/mermaid.min.js'],init:`mermaid.initialize({startOnLoad:false,securityLevel:'strict',htmlLabels:false,flowchart:{htmlLabels:false}});let n=0;window.render=async s=>(await mermaid.render('m'+(n++),s)).svg`,
  src:{flow:'flowchart TD\n A[Start here] --> B{Choice?}\n B -->|yes| C[(Store ü λ 中)]\n B -->|no| D[Skip]',state:'stateDiagram-v2\n [*] --> Still\n Still --> [*]',seq:'sequenceDiagram\n Alice->>Bob: Hello\n Note right of Bob: thinks',gantt:'gantt\n title Plan\n dateFormat YYYY-MM-DD\n section A\n Task one :a1, 2026-01-01, 30d\n Task two :after a1, 20d'},
  hostile:{image:`flowchart TD\n A@{ img: "${X}m1.png", label: "x", w: 60, h: 60 }`,htmlimg:`flowchart TD\n A["<img src='${X}m2.png'/>"]`,link:`flowchart TD\n A-->B\n click A "${X}m3"`,style:`flowchart TD\n A\n style A fill:url(${X}m4.svg#a)`}},
 viz:{mod:`const m=await import('/nm/@viz-js/viz/dist/viz.js');const v=await m.instance();window.render=async s=>v.renderString(s,{format:'svg'})`,
  src:{dot:'digraph { a[label="Start ü λ 中"]; a -> b -> c; b[shape=cylinder]; subgraph cluster_0 { label="group"; d -> e } c -> d }'},
  hostile:{image:`digraph{a[image="${X}v1.png"]}`,url:`digraph{a[URL="${X}v2"]}`}},
 d2:{mod:`const {D2}=await import('/nm/@d2lang/d2/dist/browser/index.js');const d=new D2();window.render=async s=>{const r=await d.compile(s);return await d.render(r.diagram,r.renderOptions)}`,
  src:{d2:'a -> b: hello ü λ\nc: {shape: cylinder}\nbox: { x -> y }\nb -> c'},
  hostile:{icon:`a: { icon: ${X}d1.svg }`,image:`a: { shape: image; icon: ${X}d2.png }`}},
 mathjax:{js:['@mathjax/mathjax-tex-font/tex-mml-svg-mathjax-tex.js'],pre:`window.MathJax={startup:{typeset:false}}`,init:`await MathJax.startup.promise;window.render=async s=>MathJax.tex2svg(s).querySelector('svg').outerHTML`,
  src:{tex:'\\int_0^1 x^2\\,dx=\\frac13 \\quad \\mathbb{R}\\,\\mathcal{L}\\,\\mathfrak{g}\\quad\\sum_{n=1}^{\\infty}\\left(\\frac{a}{b}\\right)^{n}',text:'\\text{für λ 中} + x'},
  hostile:{href:`\\href{${X}t1}{x}`,require:`\\require{html}\\style{background:url(${X}t2.png)}{x}`,img:`\\mmlToken{mglyph}[src="${X}t3.png"]{x}`}},
 nomnoml:{js:['graphre/dist/graphre.js','nomnoml/dist/nomnoml.js'],init:`window.render=async s=>nomnoml.renderSvg(s)`,src:{nom:'[Pirate|eyeCount: Int|raid()]-->[Treasure ü λ]'},hostile:{style:`#fill: url(${X}n1.svg#a)\n[A]`}},
 pikchr:{js:['pikchr-js/pikchr.js'],init:`const p=await loadPikchr();window.render=async s=>p.render(s).svg`,src:{pik:'box "Start" fit; arrow; circle "ü λ"; arrow; cylinder "DB"'},hostile:{}},
};
// SVG -> PNG with an explicit pixel size taken from width/height or viewBox
const RASTER=`window.raster=async (svg,scale=2)=>{
 const d=new DOMParser().parseFromString(svg,'image/svg+xml'); let el=d.documentElement;
 if(el.nodeName!=='svg'||d.querySelector('parsererror')){const h=new DOMParser().parseFromString(svg,'text/html').querySelector('svg'); if(!h) throw new Error('no svg'); el=h;}
 const vb=(el.getAttribute('viewBox')||'').trim().split(/[\\s,]+/).map(Number);
 const len=a=>{const v=el.getAttribute(a)||'';const m=v.match(/^([\\d.]+)(px|ex|em)?$/);return m?parseFloat(m[1])*(m[2]==='ex'?8:m[2]==='em'?16:1):null};
 const w=len('width')||vb[2], h=len('height')||vb[3]; if(!w||!h) throw new Error('no size');
 el.setAttribute('width',w);el.setAttribute('height',h); el.style.maxWidth='none';
 if(!el.getAttribute('color')) el.style.color='#000';
 const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(el)],{type:'image/svg+xml'}));
 const img=new Image(); img.src=url; await img.decode(); URL.revokeObjectURL(url);
 const c=document.createElement('canvas');c.width=Math.min(4096,Math.ceil(w*scale));c.height=Math.min(4096,Math.ceil(h*scale));
 const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);
 const data=c.toDataURL('image/png');
 const blob={size:Math.round((data.length-22)*3/4)};
 return {w:c.width,h:c.height,bytes:blob.size,data};
};`;

// Engines run in <iframe sandbox="allow-scripts"> (opaque origin) under a CSP that forbids every network request.
const CSP="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data:; worker-src blob: data:; connect-src blob: data:; img-src blob: data:; font-src data: blob:; style-src 'unsafe-inline'";
const HOST=`addEventListener('message',async e=>{const m=e.data,reply=o=>parent.postMessage({id:m.id,...o},'*');try{
 if(m.op==='load'){const add=t=>new Promise((ok,no)=>{const s=document.createElement('script');s.src=URL.createObjectURL(new Blob([t],{type:'text/javascript'}));s.onload=ok;s.onerror=()=>no(new Error('script blocked'));document.head.append(s)});
   if(m.pre)(0,eval)(m.pre);  for(const t of m.js)await add(t);
   if(m.esm)window.__m=await import(URL.createObjectURL(new Blob([m.esm],{type:'text/javascript'})));
   await (0,eval)('(async()=>{'+m.init+'})()'); reply({ok:1})}
 else if(m.op==='render'){const a=performance.now();const svg=await window.render(m.src);const b=performance.now();const p=await window.raster(svg);reply({ok:1,...p,rms:Math.round(b-a),pms:Math.round(performance.now()-b)})}
 else if(m.op==='escape'){const out={};for(const [k,f] of [['parentDom',()=>parent.document.title],['cookie',()=>{const v=document.cookie;if(!v)throw 0}],['storage',()=>localStorage.length],['idb',()=>indexedDB.open('x')]]){try{f();out[k]='REACHED'}catch(x){out[k]='blocked'}}
   try{await fetch('http://evil.invalid/esc');out.fetch='REACHED'}catch{out.fetch='blocked'}reply({ok:1,out})}
}catch(x){reply({err:String(x&&x.message||x).slice(0,200)})}})`;
const esm={viz:'@viz-js/viz/dist/viz.js',d2:'@d2lang/d2/dist/browser/index.js'};
const initEsm={viz:`const v=await window.__m.instance();window.render=async s=>v.renderString(s,{format:'svg'})`,d2:`const d=new window.__m.D2({workerURL:window.__workerURL});window.render=async s=>{const r=await d.compile(s);return await d.render(r.diagram,r.renderOptions)}`};
(async()=>{
 const srv=http.createServer((q,r)=>{r.writeHead(200,{'content-type':'text/html; charset=utf-8'});r.end('<!doctype html><meta charset=utf-8><title>parent secret</title><body></body>')});
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+srv.address().port;
 const browser=await pw[which].launch(which==='chromium'?{executablePath:'/usr/bin/chromium'}:{});
 console.log('SANDBOX',which,browser.version());
 const shots=[];
 for(const [k,l] of Object.entries(E)){
  const ctx=await browser.newContext(),ext=[];
  await ctx.route('**/*',rt=>{const u=rt.request().url();if(u.startsWith(origin)||/^(data|blob):/.test(u))return rt.continue();ext.push(u.replace(X,'evil:'));return rt.abort()});
  const page=await ctx.newPage(),violations=[];
  page.on('console',m=>{if(/Content Security Policy|Refused to/i.test(m.text()))violations.push(m.text().slice(0,140))});
  try{
   await page.goto(origin+'/');
   await ctx.addCookies([{name:'parentSecret',value:'s3cret',url:origin}]);console.log('  control parent cookie:',await page.evaluate(()=>document.cookie));
   const read=p=>fs.readFileSync(path.join(NM,p),'utf8');
   const srcdoc=`<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="${CSP}"><body><script>${RASTER}\n${HOST}<\/script>`;
   await page.evaluate(async doc=>{const f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts');f.style.cssText='position:fixed;left:0;top:0;width:1200px;height:800px;opacity:0;pointer-events:none;z-index:-1';f.srcdoc=doc;document.body.append(f);await new Promise(r=>f.onload=r);
    let n=0;const wait=new Map();addEventListener('message',e=>{if(e.source!==f.contentWindow)return;const w=wait.get(e.data.id);if(w){wait.delete(e.data.id);w(e.data)}});
    window.call=m=>new Promise((ok,no)=>{const id=++n;const t=setTimeout(()=>no(new Error('timeout')),30000);wait.set(id,d=>{clearTimeout(t);d.err?no(new Error(d.err)):ok(d)});f.contentWindow.postMessage({id,...m},'*')})},srcdoc);
   const t0=Date.now();
   await page.evaluate(m=>window.call(m),{op:'load',pre:k==='d2'?'window.__workerURL="data:text/javascript;base64,'+fs.readFileSync(path.join(NM,'@d2lang/d2/dist/browser/worker.js')).toString('base64')+'"':(l.pre||''),js:(l.js||[]).map(read),esm:esm[k]?read(esm[k]):'',init:initEsm[k]||l.init});
   console.log(k,'load',Date.now()-t0,'ms');
   for(const [n,src] of Object.entries(l.src)){try{const r=await page.evaluate(async s=>{const t=performance.now();const r=await window.call({op:'render',src:s});return {...r,ms:Math.round(performance.now()-t)}},src);shots.push([k+' '+n,r.data]);console.log(`  ${n} ok ${r.ms}ms (render ${r.rms} raster ${r.pms}) png=${r.w}x${r.h} ${Math.round(r.bytes/1024)}KiB`)}catch(e){console.log(`  ${n} FAIL ${e.message.split('\n')[0].slice(0,160)}`)}}
   for(const [n,src] of Object.entries(l.hostile)){ext.length=0;let res='rendered';try{await page.evaluate(s=>window.call({op:'render',src:s}),src)}catch(e){res='error '+e.message.split('\n')[0].slice(0,60)}await page.waitForTimeout(500);console.log(`  hostile ${n}: ${res}; networkRequests=${ext.length}`)}
   if(k==='viz'){ext.length=0;console.log('  escape attempts',JSON.stringify((await page.evaluate(()=>window.call({op:'escape'}))).out),'networkRequests='+ext.length)}
  }catch(e){console.log(k,'FAIL',e.message.split('\n')[0].slice(0,200))}
  if(violations.length)console.log('  csp:',[...new Set(violations)].slice(0,3).join(' | '));
  await ctx.close();
 }
 const p=await browser.newPage({viewport:{width:1100,height:800}});
 await p.setContent('<body style="margin:0;background:#888;font:12px sans-serif;display:flex;flex-wrap:wrap;gap:6px;align-items:flex-start">'+shots.map(([n,d])=>`<figure style="margin:0;background:#fff"><figcaption>${n}</figcaption><img src="${d}" style="max-width:350px;max-height:300px"></figure>`).join('')+'</body>');
 await p.screenshot({path:path.join(__dirname,`sandbox-${which}.png`),fullPage:true});
 await browser.close();srv.close();
})();
