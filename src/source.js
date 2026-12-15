export const TYPES = [
  'actdiag', 'blockdiag', 'bpmn', 'bytefield', 'c4plantuml', 'd2', 'dbml',
  'diagramsnet', 'ditaa', 'dot', 'erd', 'excalidraw', 'goat', 'graphviz',
  'lini', 'mermaid', 'nomnoml', 'nwdiag', 'packetdiag', 'pikchr', 'plantuml',
  'rackdiag', 'seqdiag', 'structurizr', 'svgbob', 'symbolator', 'tikz',
  'umlet', 'vega', 'vegalite', 'wavedrom', 'wireviz',
];

const TEXT_SEGMENTS = new Set(['text', 'code', 'bold', 'italic', 'hashtag', 'link']);

export function normalize(text) {
  // Whitespace-only lines are emptied, as linesFromBlock does, so both hash alike.
  return text.replace(/\r\n/g, '\n').replace(/\t/g, '  ').replace(/^[^\S\n]+$/gm, '');
}

// Returns { text } with the concatenated segments, or { bad } naming the first unsupported type.
function segmentText(segments) {
  let text = '';
  for (const seg of segments ?? []) {
    if (TEXT_SEGMENTS.has(seg.type)) text += seg.text ?? '';
    else if (seg.type === 'linkobj') text += seg.text?.link ?? '';
    else return { bad: seg.type || 'unknown' };
  }
  return { text };
}

export function firstLineText(block) {
  const line = block.children?.[0];
  if (!line || line.type !== 'text') return '';
  return segmentText(line.segments).text?.trim().toLowerCase() ?? '';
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
    const { text: raw, bad } = segmentText(item.segments);
    if (bad) throw unsupported(bad, emitted.length + 1);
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
  return new Error(`Line ${line}: unsupported ${type}`);
}

export async function hash(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalize(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function svgDataUri(svg) {
  const stripped = svg.replace(/^\s*<\?xml[^>]*\?>\s*/, '');
  // Only what a data: URL or the double-quoted src attribute cannot hold is escaped (about 17% smaller than encodeURIComponent).
  const escaped = stripped.replace(/[%#&<>"\x00-\x1f\x7f]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
  return `data:image/svg+xml;charset=utf-8,${escaped}`;
}

export const TITLE = 'Diagrams as Code';

export const MAX_PICTURE_BYTES = 2_097_152;
export const WARN_PICTURE_BYTES = 524_288;

export const pictureLimitMessage = (bytes) =>
  `Picture is over the ${MAX_PICTURE_BYTES / 2 ** 20} MiB limit${bytes === undefined ? '' : ` (${bytes} bytes)`}`;

export const pictureWarnMessage = (bytes) =>
  `Picture is over ${WARN_PICTURE_BYTES / 2 ** 10} KiB (${bytes} bytes) but was saved.`;

export function sizedArtifact(svg) {
  const html = `<img src="${svgDataUri(svg)}" style="max-width:100%;height:auto;display:block;background:#fff;">`;
  const bytes = new TextEncoder().encode(html).length;
  return { html, bytes, warn: bytes > WARN_PICTURE_BYTES, overLimit: bytes > MAX_PICTURE_BYTES };
}