# Context for reviewers: Thymer diagram plugin

## Concept
Port https://github.com/npgrosser/logseq-diagrams-as-code to Thymer (a note app).
A Thymer plugin renders code blocks to pictures inside the app and saves each picture in the page.
No diagram text leaves the device.

## Owner requirements (verbatim intent)
- "The implementation must be efficient: fast and low resource use."
- Math: yes. At least Mermaid, Graphviz, D2, and any engine that renders locally with a light library without a third party.
- Rendering in the browser or desktop app, no third-party services.
- Mobile must run the plugin too. Rendering once and saving the result may be more efficient.
- Target: the public Thymer plugin directory. The owner uses it for a while first; no formal success metric.
- Accepted design: engines download on first use from a public CDN at a pinned version.

## Source plugin facts
- Logseq macro `{{renderer code_diagram,TYPE,options}}` next to a code block; slash commands insert templates per type.
- 25 types sent to the kroki.io web service, plus TeX and AsciiMath rendered locally with MathJax.
- Per-diagram options: title, caption, CSS styles, Kroki options.
- In-memory LRU cache of 32 entries.
- Full source: the repository above (the local scratch copy is deleted).

## Thymer facts
SDK type definitions: `types.d.ts` in thymerapp/thymer-plugin-sdk, commit b77b884.
- Events API: lines 975-1020. Line item event: 2010-2080.
- PluginLineItem: 2327-2622 (setMetaProperty 2460, setBlob 2498, updateArtifact 2510, setHighlightLanguage 2536, delete 2598).
- createArtifact: 3446-3462. createLineItem and insert*: 3464-3512.
- UI API: from 4299.
SDK readme: `README.md` in the same repository.
- Plugin JS + CSS + config limit: 5 MiB. Install from a GitHub URL with `thymer-plugin.json`.
User docs: https://thymer.com/docs/all.md
- Line 691: a code block has a language for syntax highlighting; its lines are ordinary lines.
- The highlight language list in types.d.ts line 2318 has no mermaid, dot or d2.
- Workspaces are end-to-end encrypted and work offline.
Existing plugins: no diagram-as-code plugin found (GitHub repository search, thymer.com/plugins, awesome-thymer).

## Benchmark (measured)
Script: research/engine-bench.cjs. Output: research/engine-bench-result.txt. Headless Chromium on a desktop,
files served locally (no download time), 4x CPU throttle as phone proxy (does not affect workers).
Chosen engines: mermaid 12.4.1 (official, one chunk for each diagram type).
Also: @viz-js/viz, @d2lang/d2 0.4.0, MathJax 4 tex-svg, nomnoml, pikchr-js.

## Not verified
- How Thymer displays SVG in an image line or an HTML artifact; whether artifacts are sandboxed or run scripts.
- Whether Thymer's content security policy allows dynamic import, Wasm and workers from a CDN, on desktop and mobile.
- Whether a plugin can read the lines of a code block and detect edits in practice.
- Real phone performance. Visual fidelity of saved SVG images.
- No Thymer account has been used for testing yet.
