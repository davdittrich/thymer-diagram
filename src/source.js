export const TYPES = [
  'actdiag', 'blockdiag', 'bpmn', 'bytefield', 'c4plantuml', 'd2', 'dbml',
  'diagramsnet', 'ditaa', 'dot', 'erd', 'excalidraw', 'goat', 'graphviz',
  'lini', 'mermaid', 'nomnoml', 'nwdiag', 'packetdiag', 'pikchr', 'plantuml',
  'rackdiag', 'seqdiag', 'structurizr', 'svgbob', 'symbolator', 'tikz',
  'umlet', 'vega', 'vegalite', 'wavedrom', 'wireviz',
];

const TEXT_SEGMENTS = new Set(['text', 'code', 'bold', 'italic', 'hashtag', 'link']);

export function normalize(text) {
  return text.replace(/\r\n/g, '\n').replace(/\t/g, '  ');
}

// Returns the concatenated segment text, or null on the first unsupported segment.
function segmentText(segments) {
  if (segments === null || segments === undefined || segments.length === 0) return '';
  let out = '';
  for (const seg of segments) {
    if (TEXT_SEGMENTS.has(seg.type)) out += seg.text ?? '';
    else if (seg.type === 'linkobj') out += seg.text?.link ?? '';
    else return null;
  }
  return out;
}

export function firstLineText(block) {
  const line = block.children?.[0];
  if (!line || line.type !== 'text') return '';
  const text = segmentText(line.segments);
  if (text === null) return '';
  return text.trim().toLowerCase();
}

export function parse(text) {
  const lines = normalize(text).split('\n');
  const type = lines[0].trim().toLowerCase();
  if (!TYPES.includes(type)) return null;
  const body = lines.slice(1).join('\n');
  if (!body.trim()) return null;
  return { type, body };
}

// Walks a loaded block tree depth first; each nested level prepends two spaces.
export function linesFromBlock(block) {
  const emitted = [];
  const walk = (item, depth) => {
    if (item.type !== 'text') {
      throw unsupported(item.type || 'unknown', emitted.length + 1);
    }
    const raw = segmentText(item.segments);
    if (raw === null) throw unsupported(segmentTypeAt(item), emitted.length + 1);
    // Blank lines emit "" with no trailing spaces, but their children still count.
    emitted.push(raw.trim() === '' ? '' : '  '.repeat(depth) + raw);
    for (const child of item.children ?? []) walk(child, depth + 1);
  };
  try {
    for (const child of block.children ?? []) walk(child, 0);
    return { text: emitted.join('\n') };
  } catch (err) {
    return { text: null, error: err.message };
  }
}

function unsupported(type, line) {
  const err = new Error(`Line ${line}: unsupported ${type}`);
  err.segmentType = type;
  return err;
}

// The offending segment type of a text item whose segmentText() returned null.
function segmentTypeAt(item) {
  for (const seg of item.segments ?? []) {
    if (!TEXT_SEGMENTS.has(seg.type) && seg.type !== 'linkobj') return seg.type || 'unknown';
  }
  return 'unknown';
}

export async function hash(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalize(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function svgDataUri(svg) {
  const stripped = svg.replace(/^\s*<\?xml[^>]*\?>\s*/, '');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stripped)}`;
}

export function artifactHtml(svg) {
  return `<img src="${svgDataUri(svg)}" style="max-width:100%;height:auto;display:block;background:#fff;">`;
}

export function svgSizeCheck(html) {
  const bytes = new TextEncoder().encode(html).length;
  return { bytes, warn: bytes > 524_288, overLimit: bytes > 2_097_152 };
}