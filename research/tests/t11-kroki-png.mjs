import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const b = await puppeteer.launch({ executablePath: '/usr/bin/chromium', headless: true }); const p = await b.newPage();
const shots = [];
for (const f of fs.readdirSync('../svg').sort()) {
  const svg = fs.readFileSync('../svg/' + f, 'utf8');
  const r = await p.evaluate(async svg => { try {
    const d = new DOMParser().parseFromString(svg, 'image/svg+xml'); const el = d.documentElement; if (d.querySelector('parsererror')) return { err: 'parse' };
    const vb = (el.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const len = a => { const m = (el.getAttribute(a) || '').match(/^([\d.]+)(px|pt|mm|ex|em)?$/); return m ? m[1] * ({ pt: 4 / 3, mm: 3.78, ex: 8, em: 16 }[m[2]] || 1) : null; };
    const w = len('width') || vb[2], h = len('height') || vb[3]; if (!w || !h) return { err: 'no size ' + el.getAttribute('width') };
    el.setAttribute('width', w); el.setAttribute('height', h); el.style.maxWidth = 'none';
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(el)); await img.decode();
    const c = document.createElement('canvas'); c.width = Math.min(4096, w * 2); c.height = Math.min(4096, h * 2); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return { data: c.toDataURL('image/png'), w: c.width, h: c.height };
  } catch (e) { return { err: e.name + ' ' + e.message.slice(0, 80) }; } }, svg);
  console.log(f, r.err || `ok ${r.w}x${r.h}`); if (r.data) shots.push([f.replace('.svg', ''), r.data]);
}
await p.setViewport({ width: 1200, height: 800 });
await p.setContent('<body style="margin:0;background:#888;font:12px sans-serif;display:flex;flex-wrap:wrap;gap:6px;align-items:flex-start">' + shots.map(([n, d]) => `<figure style="margin:0;background:#fff"><figcaption>${n}</figcaption><img src="${d}" style="max-width:190px;max-height:190px"></figure>`).join('') + '</body>');
await p.screenshot({ path: '../all.png', fullPage: true }); await b.close();
