import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TYPES, normalize, firstLineText, parse, linesFromBlock, hash,
  svgDataUri, sizedArtifact, pictureWarnMessage, WARN_PICTURE_BYTES, TITLE,
} from '../src/source.js';

const textItem = (...segments) => ({ type: 'text', segments });
const t = (s) => ({ type: 'text', text: s });

test('TYPES lists the 32 Kroki types without duplicates', () => {
  assert.equal(TYPES.length, 32);
  assert.equal(new Set(TYPES).size, 32);
  for (const name of ['mermaid', 'd2', 'excalidraw', 'diagramsnet', 'wireviz']) {
    assert.ok(TYPES.includes(name), `missing ${name}`);
  }
});

test('normalize converts CRLF and tabs to two spaces', () => {
  assert.equal(normalize('a\r\nb'), 'a\nb');
  assert.equal(normalize('\tindented'), '  indented');
  assert.equal(normalize('mid\tline'), 'mid  line');
  assert.equal(normalize('a\n\t b'), 'a\n   b');
});

test('parse splits type from body, trimming and lowercasing line 1', () => {
  assert.deepEqual(parse('mermaid\ngraph TD\n  A --> B'), {
    type: 'mermaid', body: 'graph TD\n  A --> B',
  });
  assert.deepEqual(parse('  MERMAID \nbody'), { type: 'mermaid', body: 'body' });
  assert.deepEqual(parse('dot\r\ndigraph{a->b}'), { type: 'dot', body: 'digraph{a->b}' });
});

test('parse rejects unknown types and empty bodies', () => {
  assert.equal(parse('notatype\nx'), null);
  assert.equal(parse('mermaid'), null);
  assert.equal(parse('mermaid\n'), null);
  assert.equal(parse('mermaid\n   \n  '), null);
});

test('parse normalizes tabs in the body', () => {
  assert.deepEqual(parse('mermaid\n\tA --> B'), { type: 'mermaid', body: '  A --> B' });
});

test('firstLineText lowercases and trims line 1 across segment types', () => {
  const block = { children: [textItem(t(' MerMaID '))] };
  assert.equal(firstLineText(block), 'mermaid');
  assert.equal(firstLineText({ children: [{ type: 'task', segments: [t('x')] }] }), '');
  assert.equal(firstLineText({ children: [textItem({ type: 'mention', text: 'u1' })] }), '');
  assert.equal(firstLineText({}), '');
});

test('linesFromBlock joins flat text lines with mixed supported segments', () => {
  const block = {
    children: [
      textItem(t('mermaid')),
      textItem(t('graph TD'), { type: 'bold', text: 'X' }),
      textItem({ type: 'code', text: 'a=>b' }),
      textItem({ type: 'italic', text: 'i' }, { type: 'hashtag', text: '#tag' }),
      textItem({ type: 'link', text: 'https://e.com' }),
    ],
  };
  assert.deepEqual(linesFromBlock(block), { text: 'mermaid\ngraph TDX\na=>b\ni#tag\nhttps://e.com' });
});

test('linesFromBlock reads linkobj display URLs from segment.text.link', () => {
  const block = { children: [textItem({ type: 'linkobj', text: { link: 'https://x.io/p', title: 'p' } })] };
  assert.deepEqual(linesFromBlock(block), { text: 'https://x.io/p' });
});

test('linesFromBlock emits empty strings for null, empty, and blank lines', () => {
  const block = {
    children: [
      textItem(t('dot')),
      { type: 'text', segments: null },
      { type: 'text', segments: [] },
      textItem(t('   ')),
      textItem(t('digraph{a->b}')),
    ],
  };
  assert.deepEqual(linesFromBlock(block), { text: 'dot\n\n\n\ndigraph{a->b}' });
});

test('linesFromBlock rejects non-text child items with a 1-based line number', () => {
  const block = { children: [textItem(t('mermaid')), { type: 'task', segments: [t('x')] }] };
  assert.deepEqual(linesFromBlock(block), { text: null, error: 'Line 2: unsupported task' });
});

test('linesFromBlock rejects mention, ref, datetime, and icon segments', () => {
  for (const seg of [{ type: 'mention', text: 'u1' }, { type: 'ref', text: { guid: 'g' } },
    { type: 'datetime', text: 'today' }, { type: 'icon', text: 'ti-star' }]) {
    const block = { children: [textItem(t('mermaid')), textItem(t('a'), seg)] };
    assert.deepEqual(linesFromBlock(block),
      { text: null, error: `Line 2: unsupported ${seg.type}` });
  }
});

// Structure recorded from a real Thymer paste in research/tests/t1-paste-tree.txt:
// pasted indentation became nesting, and later indented lines nested under the
// blank line that replaced the empty source line.
const pasteTree = () => {
  const item = (text, children = []) => ({ type: 'text', segments: [{ type: 'text', text }], children });
  return {
    children: [
      item('mindmap', [
        item('root((top))', [
          item('alpha', [item('deep one'), item('deep two')]),
          item('beta'),
        ]),
      ]),
      item('', [
        item('other', [
          item('four spaces', [item('jump eight')]),
        ]),
      ]),
    ],
  };
};

test('linesFromBlock rebuilds pasted nesting at two spaces per level', () => {
  assert.deepEqual(linesFromBlock(pasteTree()), {
    text: [
      'mindmap',
      '  root((top))',
      '    alpha',
      '      deep one',
      '      deep two',
      '    beta',
      '', // the blank line emits "" even though its children follow
      '  other',
      '    four spaces',
      '      jump eight',
    ].join('\n'),
  });
});

test('linesFromBlock numbers errors across nested lines', () => {
  const block = {
    children: [{
      type: 'text',
      segments: [{ type: 'text', text: 'dot' }], // line 1
      children: [{
        type: 'text',
        segments: [{ type: 'text', text: 'digraph{' }], // line 2
        children: [{
          type: 'text',
          segments: [{ type: 'text', text: 'a->b' }, { type: 'mention', text: 'u1' }],
        }],
      }],
    }],
  };
  assert.deepEqual(linesFromBlock(block), { text: null, error: 'Line 3: unsupported mention' });
});

test('linesFromBlock reports non-text items nested below line 1', () => {
  const item = (text, children = []) => ({ type: 'text', segments: [{ type: 'text', text }], children });
  const block = {
    children: [item('mermaid', [item('graph TD'), { type: 'ulist', segments: [], children: [] }])],
  };
  // N counts emitted lines: "mermaid" and "graph TD" already emitted.
  assert.deepEqual(linesFromBlock(block), { text: null, error: 'Line 3: unsupported ulist' });
});

test('linesFromBlock counts the error line across all emitted lines', () => {
  const block = {
    children: [
      textItem(t('mermaid')),
      textItem(t('graph TD')),
      textItem(t('A --> B'), { type: 'unknownseg', text: '?' }),
    ],
  };
  assert.deepEqual(linesFromBlock(block),
    { text: null, error: 'Line 3: unsupported unknownseg' });
});

test('hash returns SHA-256 of the normalized text', async () => {
  assert.equal(await hash('mermaid\ngraph TD\n  A --> B'),
    '53a6c1207b23a6a4057e20fe92bead52e44f98f57cf0d65ae9f3c4ed1d3af97e');
  // \r\n -> \n and the tab -> two spaces before hashing.
  assert.equal(await hash('mermaid\r\ngraph TD\tX'),
    '410da09a6db9a2c6d3edba9122a195ca60c2cce9fb974a8e50fceee118b28d09');
});

test('svgDataUri strips the XML prolog and percent-encodes', () => {
  const uri = svgDataUri('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="x">a&lt;b</svg>');
  assert.ok(uri.startsWith('data:image/svg+xml;charset=utf-8,'));
  const encoded = uri.slice('data:image/svg+xml;charset=utf-8,'.length);
  assert.equal(encoded, '%3Csvg xmlns=%22x%22%3Ea%26lt;b%3C/svg%3E');
  assert.ok(!uri.includes('<?xml'));
});

test('svgDataUri decodes back to the SVG and stays smaller than encodeURIComponent', async () => {
  const svg = '<svg a="1" b=\'2\'><text>a&amp;b 100% #x é中\u{1F600}\n\t"q" ?x=1,2;3 \\ \x01</text></svg>';
  const uri = svgDataUri(svg);
  assert.equal(await (await fetch(uri)).text(), svg); // the browser's own data: URL decoding
  assert.ok(!/["&<>#\n\t]/.test(uri.slice('data:image/svg+xml;charset=utf-8,'.length)));
  assert.ok(uri.length < 'data:image/svg+xml;charset=utf-8,'.length + encodeURIComponent(svg).length);
});

test('sizedArtifact embeds the data URI in a quoted img with white background', () => {
  const { html } = sizedArtifact('<svg><rect/></svg>');
  assert.ok(html.includes(`src="${svgDataUri('<svg><rect/></svg>')}"`));
  assert.ok(html.includes('style="max-width:100%;height:auto;display:block;background:#fff;"'));
  assert.ok(html.startsWith('<img '));
});

test('sizedArtifact measures UTF-8 bytes and applies warn and refuse caps', () => {
  const small = sizedArtifact('<svg/>');
  const smallHtml = small.html;
  // ASCII only, so character length equals byte count.
  assert.match(smallHtml, /^[\x00-\x7F]*$/);
  assert.equal(small.bytes, smallHtml.length);
  assert.deepEqual({ warn: small.warn, overLimit: small.overLimit }, { warn: false, overLimit: false });

  // Each 'é' stays raw (2 UTF-8 bytes): 50k of them are about 100 KB, under the cap.
  const wide = sizedArtifact('<svg>' + 'é'.repeat(50_000) + '</svg>');
  const wideHtml = wide.html;
  assert.equal(wide.bytes, new TextEncoder().encode(wideHtml).length);
  assert.ok(wide.bytes > wideHtml.length);
  assert.ok(wide.bytes < 524_288);
  assert.deepEqual({ warn: wide.warn, overLimit: wide.overLimit }, { warn: false, overLimit: false });

  // 300k 'é' -> about 600k bytes clears the 524,288-byte warning cap.
  const warned = sizedArtifact('<svg>' + 'é'.repeat(300_000) + '</svg>');
  assert.deepEqual({ warn: warned.warn, overLimit: warned.overLimit }, { warn: true, overLimit: false });

  // Over the 2 MiB cap.
  const huge = sizedArtifact('<svg>' + 'a'.repeat(2_097_152) + '</svg>');
  assert.equal(huge.overLimit, true);
});

test('the warning message and the shared title keep their wording', () => {
  assert.equal(WARN_PICTURE_BYTES, 524_288);
  assert.equal(pictureWarnMessage(600_000), 'Picture is over 512 KiB (600000 bytes) but was saved.');
  assert.equal(TITLE, 'Diagrams as Code');
});
