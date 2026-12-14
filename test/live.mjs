// Live check of every Kroki type against a real server (default: plugin.json).
// Usage: npm run test:live  |  KROKI_URL=http://localhost:8000 npm run test:live
import { readFileSync } from 'node:fs';
import { TYPES } from '../src/source.js';
import { render } from '../src/kroki.js';

const config = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
const server = process.env.KROKI_URL || config.custom?.krokiUrl || 'https://kroki.io';

const SAMPLES = {
  actdiag: 'actdiag { a -> b; lane x { a; b; } }',
  blockdiag: 'blockdiag { A -> B -> C; }',
  seqdiag: 'seqdiag { a -> b [label="hi"]; }',
  nwdiag: 'nwdiag { network n { web; db; } }',
  packetdiag: 'packetdiag { 0-15: a; 16-31: b }',
  rackdiag: 'rackdiag { 8U; 1: ups; 2: web }',
  bpmn: '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="d" targetNamespace="x"><bpmn:process id="p"><bpmn:startEvent id="s"/></bpmn:process><bpmndi:BPMNDiagram id="g"><bpmndi:BPMNPlane id="l" bpmnElement="p"><bpmn:BPMNShape id="sh" bpmnElement="s"><dc:Bounds x="100" y="100" width="36" height="36"/></bpmn:BPMNShape></bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>',
  bytefield: '(draw-column-headers)\n(draw-box "a" {:span 4})\n(draw-box "b" {:span 12})',
  c4plantuml: '!include <C4/C4_Context>\nPerson(u,"User")\nSystem(s,"Sys")\nRel(u,s,"uses")',
  d2: 'a -> b: hello',
  dbml: 'Table users { id integer [primary key]\n name varchar }',
  diagramsnet: '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" value="Box" style="whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="10" y="10" width="120" height="60" as="geometry"/></mxCell></root></mxGraphModel>',
  ditaa: '+---+    +---+\n| A |--->| B |\n+---+    +---+',
  erd: '[Person]\n*name\nheight\n[City]\n*id\nPerson *--1 City',
  excalidraw: JSON.stringify({
    type: 'excalidraw', version: 2,
    elements: [
      { id: 'a', type: 'rectangle', x: 0, y: 0, width: 160, height: 80, angle: 0, strokeColor: '#000', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness: 1, opacity: 100, seed: 1, version: 1, versionNonce: 1, isDeleted: false, groupIds: [], boundElements: null },
      { id: 't', type: 'text', x: 20, y: 30, width: 100, height: 25, angle: 0, strokeColor: '#000', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness: 1, opacity: 100, seed: 2, version: 1, versionNonce: 1, isDeleted: false, groupIds: [], text: 'Hello', fontSize: 20, fontFamily: 1, textAlign: 'left', verticalAlign: 'top', originalText: 'Hello', lineHeight: 1.25 },
    ],
    appState: { viewBackgroundColor: '#ffffff' }, files: {},
  }),
  goat: ".---.     .---.\n| A +---->| B |\n'---'     '---'",
  graphviz: 'digraph{a->b}',
  dot: 'digraph{a->b}',
  mermaid: 'flowchart TD\n A[Start] --> B{ok?}',
  nomnoml: '[A]->[B]',
  pikchr: 'box "A"; arrow; box "B"',
  plantuml: '@startuml\nAlice -> Bob: hi\n@enduml',
  // Multi-line DSL sample that replaced the single-line payload returning 400.
  structurizr: 'workspace {\n model {\n u = person "U"\n s = softwareSystem "S"\n u -> s "uses"\n }\n views {\n systemContext s "k" {\n include *\n autolayout\n }\n }\n}',
  svgbob: '+---+\n| A |-->\n+---+',
  // Replaces the module payload that returned 400 on kroki.io.
  symbolator: 'entity demo is port (a : in std_logic; y : out std_logic); end entity;',
  lini: 'a -> b',
  tikz: '\\documentclass{standalone}\n\\usepackage{tikz}\n\\begin{document}\n\\begin{tikzpicture}\\draw (0,0) circle (1); \\node at (0,0) {$\\int_0^1 x^2$};\\end{tikzpicture}\n\\end{document}',
  umlet: '<diagram program="umlet" version="15.1"><zoom_level>10</zoom_level><element><id>UMLClass</id><coordinates><x>0</x><y>0</y><w>100</w><h>40</h></coordinates><panel_attributes>Class</panel_attributes><additional_attributes/></element></diagram>',
  vega: JSON.stringify({ $schema: 'https://vega.github.io/schema/vega/v5.json', width: 100, height: 100, marks: [{ type: 'rect', encode: { enter: { x: { value: 0 }, y: { value: 0 }, width: { value: 50 }, height: { value: 50 }, fill: { value: 'steelblue' } } } }] }),
  vegalite: JSON.stringify({ data: { values: [{ a: 'x', b: 2 }, { a: 'y', b: 5 }] }, mark: 'bar', encoding: { x: { field: 'a', type: 'nominal' }, y: { field: 'b', type: 'quantitative' } } }),
  wavedrom: '{signal:[{name:"clk",wave:"p....."},{name:"d",wave:"x.34x."}]}',
  wireviz: 'connectors:\n  X1: {pincount: 2}\n  X2: {pincount: 2}\ncables:\n  W1: {wirecount: 2}\nconnections:\n  - - X1: [1,2]\n    - W1: [1,2]\n  - - X2: [1,2]\n    - W1: [1,2]',
};

const missing = TYPES.filter((type) => !SAMPLES[type]);
if (missing.length > 0) {
  console.error(`No sample for types: ${missing.join(', ')}`);
  process.exit(1);
}

console.log(`Kroki server: ${server}`);
const ok = [];
const outages = []; // 503 helper downtime, reported apart from real failures
const failed = [];

for (const type of TYPES) {
  const started = Date.now();
  try {
    const svg = await render(server, type, SAMPLES[type]);
    const ms = Date.now() - started;
    ok.push(type);
    console.log(`OK      ${type.padEnd(12)} ${svg.length}B in ${ms}ms`);
  } catch (err) {
    if (err.status === 503) {
      outages.push(type);
      console.log(`OUTAGE  ${type.padEnd(12)} helper unavailable (503)`);
    } else {
      failed.push({ type, err });
      console.log(`FAIL    ${type.padEnd(12)} ${err.status ?? err.message}`);
    }
  }
}

console.log(`\n${ok.length} ok, ${outages.length} outage(s)${outages.length ? ` [${outages.join(', ')}]` : ''}, ${failed.length} failed`);
// A run where every type is an outage verified nothing.
process.exit(failed.length > 0 || ok.length === 0 ? 1 : 0);