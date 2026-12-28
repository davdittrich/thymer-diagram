# Diagrams as code for Thymer

* **Author:** davdittrich
* **Status:** Draft; version 0.2.0 changes the storage model (next section)
* **Date:** 2026-12-14

## Version 0.2.0: one line per diagram

Version 0.2.0 replaces the pair "code block plus picture below it" with one
artifact line per diagram. This section is the current model. The sections after
it describe the 0.1.0 pair and still hold for the rendering, consent, size and
Kroki rules; where they speak of the code block as the home of the source, this
section wins.

**Why:** a plugin cannot fold or hide a code block (the SDK has no fold call,
and Thymer keeps fold state in browser storage, `research/tests/t13-nesting.txt`).
An artifact line cannot hold child lines either. The source therefore lives in a
property of the artifact line (`research/tests/t14-prop-size.txt`: byte-exact up
to at least 4.75 MB, kept by `updateArtifact`, not shown in the page text).

**Data:** the artifact line has `dg-code` (the full source, the Kroki type on
line 1) and `dg-hash` (the SHA-256 of the normalized source; `null` while the
picture is outdated. `test/app.mjs` confirms that the desktop SDK keeps the key
with a `null` value). The title is the Kroki type. The line starts collapsed, as
every new artifact line does. `dg-src` appears only during a conversion;
adoption sets it to `null` after the block is gone, and a stale one is harmless because only existing
code blocks are matched against it.

**Draw** reads the page once and sorts the work:

* a code block whose picture already holds `dg-code` is a retry of an
  interrupted conversion: the block is deleted only while its text still equals
  the stored `dg-code`. Newer text stays, and the artifact drops `dg-src`, so
  the block becomes a new diagram on the next Draw;
* a code block with a picture whose `dg-hash` matches its text is adopted
  without a request or a consent prompt: the artifact gets `dg-code` and
  `dg-hash`, then the block is deleted;
* any other valid block is rendered, then adopted;
* an artifact with `dg-code` and a `dg-hash` that differs from the hash of its
  code is rendered again.

Adoption writes the tags before it deletes anything. It reads the live block
again before the write and before the delete, and stops with "block changed
while drawing" when the text moved. A small window remains between the second
read and the delete. The block delete removes its lines deepest-first and refuses
to run when an artifact line sits inside the block.

**Panel:** lists the artifacts that hold `dg-code`. Typed code blocks are not
listed; a hint tells the user to run Draw. **Save** needs consent, renders first
and changes nothing when the render fails. It then writes `dg-code` with a
`null` `dg-hash`, replaces the picture and sets `dg-hash`. A failure after the code
write leaves the user's code stored and the picture marked outdated, so the next
Draw converges on the user's code. A conflict check compares the live `dg-code` with
the text the panel opened; it runs inside the per-artifact save queue, so a Draw
or another panel cannot slip a write in between.

**Known limits:** the source is not found by page search and is edited only in
the panel; another plugin can read the property; a duplicated 0.1.0 pair leaves
one plain picture without `dg-code`.

## Overview

This design describes a Thymer plugin that turns diagram text into a picture.
The Kroki web service draws it, and the plugin saves the SVG in an HTML
artifact line (a Thymer line that displays HTML inside a page).
The text stays in a standard Thymer code block, and a side panel lets you type
it.
The author will publish the plugin to the Thymer plugin directory after
initial personal use.

## The Problem

Thymer has no way to show a diagram written as text.
Markdown-prefixed lines typed straight into a Thymer code block change into
headings, lists, or tasks.
Thymer also does not show an SVG file in an image line.

**Privacy consequence:** sending diagram text to a remote Kroki server moves
that text outside your end-to-end encrypted workspace.

## Goals

* Draw every diagram type that Kroki offers (subject to server helper
  availability).
* Save the picture as SVG in the page.
* Let you create and edit a diagram by typing in a side panel with live
  preview.
* Save all non-tab characters typed in the panel, converting each tab to two
  spaces and emptying whitespace-only lines.
* Keep every non-indentation character of pasted source and its nesting
  structure; original indent widths become two spaces per level.
* Change or delete your lines only in the block you opened, and only on
  **Save**.
* Show a saved picture on another device without contacting Kroki.
* Send diagram text only when you draw, save, or preview, and only to the
  configured server.
* Work in the desktop app and the phone apps.
* Install from a GitHub address.

## Non-Goals

* Drawing on the device, and drawing while offline.
* A math type. Write a TikZ diagram for a formula.
* PNG pictures.
* Automatically expanding new artifact lines. A new artifact line starts
  collapsed.
* Stopping Thymer from reformatting text typed straight into a code block.
* Automatic redraw after a block changes outside the panel.
* Custom diagram titles, captions, CSS options, Kroki diagram options, and
  templates.
* Dark-mode backgrounds. Pictures have a white background.
* Import of Logseq `{{renderer}}` blocks.

## Open Questions

* **Phones:** do artifact lines and the panel work in the Thymer phone app?
  Verify with an early phone Go/No-Go smoke test before building the full UI.
* **Kroki terms:** may a published plugin rely on the free `kroki.io` server?
  The author could not retrieve the terms page; verify it before publishing to
  the plugin directory.
* **Collapsed lines:** does a line you opened stay open on your other devices?

## Critical User Journeys (CUJs)

### CUJ 1: Create a diagram

* **Given:** a page is open, the plugin is installed, and the network works.
* **When:** you open the panel, choose a new diagram, type, and save.
* **Then:** the plugin adds one artifact line. Its `dg-code` property holds
  your text. Version 0.1.0 inserted a code block above the line.

### CUJ 2: Edit a diagram

* **Given:** a page with a diagram artifact line.
* **When:** you open it in the panel, change the text, and save.
* **Then:** the same artifact line changes, source and picture. The plugin adds
  no new line.

### CUJ 3: Draw pasted blocks

* **Given:** a page with pasted diagram blocks.
* **When:** you run the draw command.
* **Then:** each block without a current artifact receives one. Existing
  up-to-date pictures remain unchanged.

### CUJ 4: View on another device

* **Given:** a page with saved pictures, synced to a second device.
* **When:** you open the page and expand an artifact line.
* **Then:** the SVG renders and the plugin sends nothing to Kroki.

### CUJ 5: Mistake in the text or no network

* **Given:** the panel is open on a diagram.
* **When:** Kroki rejects the text or the plugin cannot reach it.
* **Then:** the panel shows the reason, keeps your text, and keeps the last
  good picture.

## Technical Plan (Architecture)

The plugin registers as a global Thymer SDK plugin (runs across all pages in
the workspace). In the SDK, a page is a `record`.

```mermaid
flowchart LR
  Panel[Side panel] --> Writer[Block writer]
  Writer --> Block[(Code block)]
  Command[Draw command] --> Reader[Block reader]
  Block --> Reader
  Reader --> Panel
  Panel --> Client[Kroki client]
  Reader --> Client
  Client -- diagram text --> Kroki([Kroki server])
  Client -- SVG --> Picture[(Artifact line)]
  Client -- SVG --> Panel
```

### What is stored

| Item | Form |
| --- | --- |
| Source | A code block. Line 1 is the Kroki type, then the diagram text |
| Picture | An artifact line (`title: type`) with the SVG, directly after the block |
| Link | Property `dg-src` on the artifact line holds the block ID |
| Freshness | Property `dg-hash` holds the SHA-256 of the normalized source (block text rebuilt from the tree: two spaces per nesting level, `\n` line endings, tabs as two spaces, whitespace-only lines emptied) |
| Server | `custom.krokiUrl` in the plugin configuration |

The types are:

```text
actdiag     blockdiag   bpmn        bytefield   c4plantuml  d2          dbml
diagramsnet ditaa       dot         erd         excalidraw  goat        graphviz
lini        mermaid     nomnoml     nwdiag      packetdiag  pikchr      plantuml
rackdiag    seqdiag     structurizr svgbob      symbolator  tikz        umlet
vega        vegalite    wavedrom    wireviz
```

On 2026-12-14, 29 of 32 types in
[t11-kroki-types.txt](../../research/tests/t11-kroki-types.txt) returned
HTTP 200 SVG: `diagramsnet` returned 503 (helper down; kept in the list for
self-hosted servers that enable it), while `structurizr` and `symbolator`
returned 400 on the probe payloads in
[t11-kroki-types.py](../../research/tests/t11-kroki-types.py) and await
verification via `test/live.mjs`.

### Block reader and writer

A diagram block is an unstyled `'block'` item (`!item.getBlockStyle()`) whose
lines are `'text'` child items and whose line 1 (`children[0]`) is a type name.
Spaces around the name and letter case do not matter; the reader skips blocks
with an empty body after line 1.
The reader loads each unstyled `'block'` item via `await block.getTreeContext()`
before checking `children[0]`, rather than relying on the nullable `.children`
cache or single-level `getChildren()`.
The flat list from `getLineItems` is not in page order, so the reader indexes
items by `parent_guid` and walks top-level items in pre-order.
This design assumes `getLineItems(false)` returns top-level siblings in page
order, which `test/app.mjs` will verify.
Because pasted blocks nest indented lines under line 1 (`children[0]`), the
reader walks all of `block.children` from index 0 (including `children[0]`'s
descendants at indent level 1 = two spaces) and lets `parse` split line 1
(`type`) from `body`.
The reader extracts text from plain, formatted, tag, and link segments, emits
`""` for blank lines while recursing through blank parent lines, and rejects
non-`'text'` items or embedded mentions, refs, dates, or icons with an error.
Direct children of the code block get zero leading spaces, and each nested
level adds two spaces (prepended to any existing text on that line).
Thymer turns pasted indentation into nesting, so walking the loaded child tree
with two spaces per level restores the structure.
The original indent width of pasted text is lost.

The writer stores one `'text'` line for each source line via `createLineItem`
or `setSegments` (which preserve leading spaces and markdown prefixes, and
which `test/app.mjs` will verify), without nesting and normalizing any
non-`'text'` child items to `'text'`.
Thymer removes a leading tab, so the writer converts each tab to two spaces
(normalizing mid-line tabs as well for consistency).
For nested or non-`text` blocks, the writer creates the new `'text'` lines
after existing descendants first, then deletes old descendants deepest-first,
because Thymer rejects deleting a parent that still has children.
A failure before the first delete restores changed lines and removes new ones.
After the first delete the new lines stay, so no content is lost.

### Kroki client

The Kroki client sends `POST {server}/{type}/svg` with the diagram text as
`text/plain`.
The first line with the type name is not sent.
It strips any trailing slash from `server`, parses with `new URL()` (rejecting
query strings, fragments, and embedded credentials), and allows `https:` for any
host or `http:` only on loopback (`localhost`, `127.0.0.1`, or `[::1]`, any
port).
A request stops after 30 seconds; caller aborts are distinct from timeouts.
On a status other than 200, the client shows the error's first five lines.
On 200 OK, it checks that `Content-Type` includes `svg` or that `<svg` appears
within the leading 512 trimmed characters (handling `<?xml ...?>` prologs).
The Draw command retries a block once after a 502, 503, 504 or a network
failure, after one second, unless a 429 has stopped the queue; the side panel
and timeouts never retry.
`test/app.mjs` will verify browser CORS from the Thymer origin.

### Picture

Both the side-panel preview and the artifact HTML render the SVG via a
double-quoted `<img src="data:image/svg+xml;charset=utf-8,...">` URI. The plugin
strips any XML prolog and percent-encodes the characters in
`[%#&<>"\x00-\x1f\x7f]`, which a data URL or the attribute cannot hold. The image has a white background and
`max-width: 100%; height: auto; display: block`. Measured on live Kroki
SVGs, this is about 17% smaller than `encodeURIComponent` and decodes to the
same text through the WHATWG data URL rules. Desktop rendering of the artifact
is checked by `test/app.mjs`.
This avoids custom string SVG sanitization and relies on browser-enforced `<img>`
isolation against script execution and network loads.

Encoded `artifactHtml` payloads over 512 KiB (524,288 UTF-8 bytes) trigger a
warning, and the plugin refuses payloads over 2 MiB (2,097,152 UTF-8 bytes).
This is the plugin's own cap: Thymer's upload limit is 30 MiB (measured on
desktop 1.0.20).
Preview and draw also stop reading a Kroki response past 2 MiB of SVG bytes.
The save limit applies to the encoded artifact, which can be larger.

`test/app.mjs` will verify Thymer's artifact iframe sandbox, CSP, and expanded
height behavior.

Creating a new artifact resolves `parentItem` (mapping a `PluginRecord` parent
to `null` for top-level blocks) so nested artifacts stay directly after their
block, passing `title: type` to `createArtifact`; if setting properties fails
on a new artifact, the plugin deletes it and reports an error.
Updating a picture replaces the HTML and title on the same line.
A new artifact line is collapsed. It stays open on that device after you expand
it.

### Draw command

**Draw diagrams on this page** reads the page without transcluded lines
(embedded references from other pages).
When at least one block requires rendering on a non-loopback server, it checks
origin-keyed consent in `localStorage` (the plugin does not save declined
consent and prompts again on the next action, falling back to per-session
memory if `localStorage` throws).
For each diagram block it finds the artifact matching `dg-src === block.guid`
(preferring one with the same `parent_guid` as the block, then first match)
and compares `dg-hash`.
The draw command leaves duplicated or orphaned artifacts with stale `dg-src`
untouched until the user deletes them.
It renders missing and outdated blocks with bounded concurrency of 3 (capping
concurrent connections to `kroki.io` and mobile radios).
Declined consent or an HTTP 429 response halts remaining queued blocks; partial
failures report counts and the first error in one summary notice.

### Side panel

A command opens a panel beside the page. The panel stays on that page until
the user clicks **Switch to current page**.
It reads the page without transcluded lines (`getLineItems(false)`), lists the
diagram blocks of that page in document tree order, and offers **New diagram**.

A plain text box holds the source (including the Kroki type on line 1), and the
preview shows the SVG as an `<img>`.
Auto-preview is on by default with an 800 ms debounce after typing stops,
alongside a manual-preview toggle and **Preview** button.

For non-loopback servers, a first-use notice asks consent (keyed by server
origin in `localStorage`, falling back to per-session memory if `localStorage`
throws; the plugin does not save declined consent) before any outbound Kroki
request (auto-preview, manual preview, or Save-time rendering).
If consent is declined on Save, Save writes only the normalized block without
rendering or updating the artifact.
Each new preview trigger, block switch, or panel close aborts any in-flight
preview request, and the panel discards responses whose hash no longer matches
the current normalized source.
The panel caches the latest `{ hash, svg }` from preview so **Save** reuses it
without a second Kroki request when the normalized source matches.

On **Save**, **New diagram** inserts a new block at the top of the page
(`afterItem = null`) and immediately binds the panel to the new `block.guid`
before rendering or saving the artifact so retrying Save never creates a
duplicate block.
For an existing block, Save checks open-time hash against live block hash
before rewriting (if the opened block was deleted externally, it offers
**Create new** or **Cancel**; on hash conflict, Save aborts and shows an inline
banner offering **Reload** or **Overwrite**).

If saving the block fails mid-Save, the panel keeps its in-memory text buffer,
and shows an error banner. The retry checks for a conflict again.
If rendering fails, the existing picture and old `dg-hash` stay untouched.
If saving the picture fails, a changed picture never keeps a current `dg-hash`,
so the draw command sees it as outdated.

### Line commands

A note line that starts with `!` runs a command when the user presses Enter.
The bundled `thymer-line-commands` package reads the line and calls the plugin.
Only `src/plugin.js` writes or deletes the command line.

* `!diagram [type]` opens the editor. With a type, the editor starts with that
  type on line 1. With no type, it starts with the Mermaid starter. An unknown
  type shows a toast and keeps the line.
* `!diagram-draw` draws the diagrams on the page, as the Draw command does.

The plugin removes the command line first. A line with no children is deleted. A line with
children is cleared, because Thymer does not delete a parent. The cleared line
stays on the page.

The new diagram goes where the command line was. It goes after the previous
sibling of the command line. With no previous sibling, it goes first under the
parent, or at the top of the page. After a cleared line, it goes after that
line.

If the user edits the command line after Enter, the plugin leaves the line as
the user wrote it. It shows the toast "The line changed; run the command again."

Before Save, a click on another note line moves the target to after that line.

## Alternatives Considered

### Draw on the device with downloaded engines

* **Pros:** diagram text stays in the workspace; works offline.
* **Cons:** covers only six notations, adds large engine downloads, and
  requires maintaining a custom sandboxed runner.
* **Reason for Rejection:** Does not meet the goal of supporting all Kroki
  diagram types with low resource use.

### PNG in an image line

* **Pros:** verified in [t3-png-control.txt](../../research/tests/t3-png-control.txt);
  the picture shows without a click.
* **Cons:** requires rasterizing the image and blurs when you zoom on high-DPI
  screens.
* **Reason for Rejection:** Raster output degrades text sharpness.

### SVG file in an image line

* **Pros:** one native line that shows at once.
* **Cons:** verified in
  [t1-typed-and-svg.txt](../../research/tests/t1-typed-and-svg.txt); Thymer
  stored the file but rendered nothing.
* **Reason for Rejection:** Thymer does not display SVG files in image lines.

### A hidden block property names the type

* **Pros:** the source stays pure diagram text.
* **Cons:** a pasted block has no type, and copy or export can drop custom
  properties.
* **Reason for Rejection:** Breaks pasted diagram blocks and portability across
  markdown copy/export.

### Guess the type from the text

* **Pros:** nothing to add to the source.
* **Cons:** notations overlap (`dot`/`graphviz`, `mermaid`/`c4plantuml`) and
  many formats lack a unique header.
* **Reason for Rejection:** Ambiguous detection causes wrong Kroki endpoint
  calls and silent syntax errors.

### Paste as the only way to enter source

* **Pros:** no editor UI to build or maintain.
* **Cons:** users cannot write or fix a diagram inside Thymer without an
  external editor, because Thymer reformats markdown-prefixed typed lines.
* **Reason for Rejection:** Fails the core editing workflow in version 1.

### Require a user-configured Kroki server instead of `kroki.io` default

* **Pros:** prevents accidental data transfer from an E2EE workspace.
* **Cons:** blocks zero-setup use for users who do not self-host Kroki.
* **Reason for Rejection:** High setup friction; mitigated instead by a
  first-use consent gate, visible server URL, and manual-preview toggle.

### Inline sanitized SVG in the artifact

* **Pros:** selectable text and no data-URI size expansion.
* **Cons:** requires a DOM sanitizer or fragile string stripping to block XSS
  vectors (`<animate>`, `<use>`, `<foreignObject>`).
* **Reason for Rejection:** `<img>` data URI enforces browser isolation with
  zero runtime dependencies; inline sanitized SVG is reserved only as a mobile
  fallback if phone WebKit clips `<foreignObject>`.

## Risks & Mitigations

* **Origin CORS & Thymer CSP:** Thymer's CSP (`connect-src`) or Kroki CORS
  headers could block outbound `fetch()` from the Thymer origin.
  *Mitigation:* treat `test/app.mjs` CORS/fetch verification as a release
  Go/No-Go gate.
* **Mobile platform viability:** HTML artifact lines, `<foreignObject>` /
  `data:` fonts inside `<img>` SVGs, or the side panel could behave differently
  in the Thymer phone app. *Mitigation:* run an early phone Go/No-Go smoke test
  on `mermaid`, `d2`, and the side panel before building the full side-panel UI;
  if `<foreignObject>` fails inside `<img>` on phone WebKit, fall back to
  inline sanitized SVG inside Thymer's artifact iframe.
* **`kroki.io` Terms of Service & availability:** The author could not retrieve
  the terms page during research, and helper services (like `diagramsnet`) can
  return 503 or 429. *Mitigation:* verify `kroki.io` Terms before publishing
  to the Thymer plugin directory; allow `custom.krokiUrl` override; fail
  429/5xx; the Draw command retries 502/503/504 once.
* **E2EE workspace boundary:** rendering sends diagram source out of the
  encrypted workspace. *Mitigation:* display the target server URL in the
  panel and require origin-keyed first-use consent in both the draw command and
  panel before sending to a non-loopback server.
* **SVG XSS and frame isolation:** raw SVG inline HTML allows scripts and
  `<foreignObject>`. *Mitigation:* render via encoded `<img>` data URI so
  browsers block script execution and network loads; verify artifact frame
  sandbox/CSP in `test/app.mjs`.
* **Large SVG payloads:** embedded fonts (`d2`, `excalidraw`, `tikz`) and
  complex `wavedrom` SVGs can bloat page sync and mobile memory. *Mitigation:*
  warn above 512 KiB and refuse saving encoded `artifactHtml` payloads above
  2 MiB (Thymer's own limit is 30 MiB).
* **Pasted indentation loss:** Thymer collapses pasted 4-space/8-space indents
  into 2-space tree nesting
  ([t1-paste-tree.txt](../../research/tests/t1-paste-tree.txt)).
  *Mitigation:* document the 2-space normalization and only rewrite the block
  opened and saved in the panel.

## Detailed Implementation Plan

The code is plain JavaScript (`"type": "module"`), bundled with esbuild using
the Thymer SDK build settings: format `iife`, `globalName: 'plugins'`,
`keepNames: true`, `.css` loaded as text. The plugin has no runtime package
dependencies.

### Implementation Phases & Checkpoints

1. **Phase 1 — Pure Core:** `package.json`, `src/source.js`, `src/kroki.js`,
   `test/source.test.js`, `test/kroki.test.js`. Checkpoint: `npm test` passes.
2. **Phase 2 — Page I/O & Draw:** `src/page.js`, `src/draw.js`,
   `test/page.test.js`, `test/draw.test.js`. Checkpoint: `npm test` passes.
3. **Phase 3 — Plugin, Panel, Bundle & Mobile Gate:** `plugin.json`,
   `thymer-plugin.json`, `src/plugin.js`, `src/panel.js`, `src/panel.css`,
   `dist/plugin.js`. Checkpoint: `npm run build && npm test && npm run
   check:dist` passes, followed by the author's manual smoke test in the Thymer
   phone app (1 `mermaid` + 1 `d2` artifact via `<img>` data URI and the
   built panel) — distinct from the end-to-end Phase 4 check (Beads ticket
   `tdg-qgd`).
4. **Phase 4 — Live, App & Docs:** `test/live.mjs`, `test/app.mjs`,
   `README.md`, `LICENSE`, `.gitignore`. Checkpoint: `npm run test:live` and
   `node test/app.mjs` pass.

### Target Files to Create/Modify

#### 1. `package.json` (Create)

* **Changes:** `"name": "thymer-diagrams-as-code"`, `"version": "0.1.0"`,
  `"type": "module"`, scripts:
  * `build`: `esbuild src/plugin.js --bundle --format=iife
    --global-name=plugins --keep-names --loader:.css=text
    --outfile=dist/plugin.js`
  * `test`: `node --test test/*.test.js`
  * `test:live`: `node test/live.mjs`
  * `check:dist`: `node --input-type=module -e "import{execSync}from'node:child_process';
    import{readFileSync}from'node:fs';const b=execSync('npx esbuild
    src/plugin.js --bundle --format=iife --global-name=plugins --keep-names
    --loader:.css=text');if(!b.equals(readFileSync('dist/plugin.js')))
    process.exit(1)"`
  Development packages: `esbuild` (`0.25.12`, exact, so `check:dist` compares the same build) and `chrome-remote-interface`
  (`^0.33.2`).

#### 2. `plugin.json` (Create)

* **Changes:** `name` `"Diagrams as Code"`, `icon` `"ti-sitemap"`,
  `description` `"Render diagrams from code blocks with Kroki and save SVGs
  as artifacts."`, `ver` `1`, `custom` `{"krokiUrl": "https://kroki.io"}`.

#### 3. `thymer-plugin.json` (Create)

* **Changes:** `id` `davdittrich.diagrams-as-code`, `name`
  `"Diagrams as Code"`, `author` `"davdittrich"`, `version` `0.1.0`,
  `type` `global`, `files.config` `plugin.json`, `files.js` `dist/plugin.js`.

#### 4. `src/plugin.js` (Create)

* **Changes:** `export class Plugin extends AppPlugin`. `onLoad` reads `const
  krokiUrl = this.getConfiguration().custom?.krokiUrl || 'https://kroki.io'`,
  initializes `state = { activeRecord: null, krokiUrl, ui: this.ui, events:
  this.events, consentMemory: new Set() }`, and calls
  `this.ui.injectCSS(panelCss)`.
  It registers **Draw diagrams on this page** (`icon: 'ti-sitemap'`) and **Edit
  diagrams on this page** (`icon: 'ti-edit'`) via
  `this.ui.addCommandPaletteCommand`.
  It also registers `this.ui.registerCustomPanelType('diagram-editor', (panel)
  => mountPanel(panel, state))`.
  Each command refreshes `state.krokiUrl` from
  `this.getConfiguration().custom?.krokiUrl || 'https://kroki.io'` and reads
  `const record = this.ui.getActivePanel()?.getActiveRecord()`.
  If `!record`, it shows `{ title: 'Diagrams as Code', message: 'Open a page
  first.', dismissible: true }` via `this.ui.addToaster`.
  The `async` draw command calls `drawPage(record, state.krokiUrl, this.ui,
  consentFn)`, where `consentFn(origin)` checks `localStorage` (falling back
  to `state.consentMemory` if `localStorage` throws) for `dg-consent:<origin>`
  and prompts via `window.confirm(\`Send diagram text to ${origin}?\`)`
  (storing `'1'` if accepted).
  The `async` editor command sets `state.activeRecord = record`, gets `const
  panel = (await this.ui.createPanel()) ?? this.ui.getActivePanel()`, and if
  non-null calls `panel.navigateToCustomType('diagram-editor')`.

#### 5. `src/source.js` (Create)

* **Changes:** pure functions with no DOM dependency.
  * `TYPES`: the 32 Kroki type names from
    [t11-kroki-types.txt](../../research/tests/t11-kroki-types.txt).
  * `normalize(text)`: converts `\r\n` to `\n` and each tab to two spaces,
    and empties whitespace-only lines.
  * `firstLineText(block)`: reads `block.children?.[0]` using the same segment
    rules as `linesFromBlock` (returning `""` on non-`text` items or
    unsupported segments) and returns `trim().toLowerCase()` so
    `diagrams(record)` can identify diagram blocks even when line 2+ has an
    unsupported segment.
  * `parse(text) -> {type, body} | null`: calls `normalize(text)`, lowercases
    trimmed line 1, preserves `body` as `lines.slice(1).join('\n')`, and
    returns `null` if line 1 is not in `TYPES` or `body.trim()` is empty.
  * `linesFromBlock(block) -> {text, error}`: walks loaded `children` depth
    first, treating `null`/`[]` as empty. Direct children of `block` get 0
    leading spaces and each nested level adds 2 spaces; any blank line
    (`rawText.trim() === ''` at any depth) emits `""` with no trailing spaces
    while recursing. It reads `segment.text ?? ''` for `text`, `code`, `bold`,
    `italic`, `hashtag`, and `link` segments, and `segment.text?.link ?? ''`
    for `linkobj` (empty or `null` `segments` yield `""`). On the first
    non-`text` child item or unlisted/`mention`/`ref`/`datetime`/`icon`
    segment, it stops and returns `{ text: null, error: "Line N: unsupported
    <type>" }` where `N = emittedLines.length + 1` (1-based across all emitted
    lines, including line 1) and `<type>` falls back to `segment.type ||
    item.type || 'unknown'`.
  * `async hash(text)`: calls `normalize(text)` internally and returns SHA-256
    hex via `crypto.subtle.digest`.
  * `svgDataUri(svg)`: strips any XML prolog and percent-encodes only
    `[%#&<>"\x00-\x1f\x7f]` after `data:image/svg+xml;charset=utf-8,`.
  * `artifactHtml(svg)`: wraps `svgDataUri(svg)` in double-quoted `<img
    src="..." style="max-width:100%;height:auto;display:block;background:#fff;">`.
  * `svgSizeCheck(html)`: checks UTF-8 byte length of encoded `artifactHtml`
    (> 524,288 warns; > 2,097,152 refuses) and returns `{
    bytes, warn, overLimit }`.

#### 6. `src/kroki.js` (Create)

* **Changes:** `validateServer(server) -> URL` and `render(server, type, body,
  signal) -> Promise<string>`. `validateServer` strips trailing `/` from
  `server`, parses with `new URL()` (rejecting `search`, `hash`, `username`,
  and `password`), and accepts `https:` for any host or `http:` only when
  `hostname` is `localhost`, `127.0.0.1`, or `[::1]` (throws `Error`
  otherwise). `render` derives `base = validateServer(server).href.replace(/\/+$/,
  '')` and sends `POST ${base}/${type}/svg` with `Content-Type: text/plain`. It
  times out after 30 seconds using a timeout
  controller combined with `[timeoutSignal, signal].filter(Boolean)` via
  `AbortSignal.any`; if `signal?.aborted`, it rethrows `AbortError` without a
  timeout message, whereas a timeout throws `Error("cannot reach server")`.
  Validates `200 OK` has SVG `Content-Type` or `<svg` in the first 512 trimmed
  chars (otherwise throws `Error("server returned non-SVG response")`). Errors
  say `"cannot reach server"` or attach `err.status = res.status` and give the
  status and first five lines of Kroki's message; `render` does not retry
  (the Draw command does, see above).

#### 7. `src/page.js` (Create)

* **Changes:** the only module that reads or writes Thymer line items.
  * `diagrams(record)`: calls `await record.getLineItems(false)`, loads each
    unstyled `'block'` item (`!item.getBlockStyle()`) via `await
    item.getTreeContext()` before checking `firstLineText(item)` against
    `TYPES`, and indexes all items by `parent_guid` to walk from top-level
    items (`!item.parent_guid || item.parent_guid === record.guid`) in
    pre-order without reading `.children` on non-`block` ancestors.
  * `picture(items, block)`: returns the item where `item.type === 'artifact'`
    and `item.props?.['dg-src'] === block.guid`, preferring one with the same
    `parent_guid` as `block`, then first matching item.
  * `createBlock(record, text)`: calls `normalize(text)` and inserts a `block`
    line at the top of the page via `record.createLineItem(null, null,
    'block', null, null)`. It awaits `block.setHighlightLanguage('plaintext')`
    (ignoring `false`) and adds one `text` child per line via
    `createLineItem(block, prev, 'text', [{ type: 'text', text: line }],
    null)`. Throws `Error` if any `createLineItem` returns `null` and returns
    the created `block` (`PluginLineItem`).
  * `writeBlock(record, block, text)`: calls `normalize(text)` and loads
    subtree via `await block.getTreeContext()`. If flat (`children.every(c =>
    !c.children?.length)`) and all children have `type === 'text'`, it reuses
    lines via `setSegments`, adds the rest, and deletes surplus lines.
    Otherwise, it creates the new `'text'` lines using `afterItem =
    block.children?.at(-1) ?? null` first, then deletes
    `[...descendants].reverse()` deepest-first; if `createLineItem` or
    `delete` fails mid-write, it rolls back any newly created lines and throws
    `Error` (also throwing `Error` if `setSegments` returns `false`).
  * `savePicture(record, block, type, html, hash)`: locates existing artifact
    via `picture(await record.getLineItems(false), block)`. On existing, calls
    `updateArtifact({ html, title: type })` and throws `Error` on `false`.
    Otherwise it calls `record.createArtifact(parentItem, block, { title: type,
    html })` with `parent = block.parent_guid && block.parent_guid !==
    record.guid ? await block.getParent() : null` and `parentItem = parent ===
    record ? null : parent` (throwing `Error` on `null`). For both existing
    and newly created artifacts, it then calls `setMetaProperties({ 'dg-src':
    block.guid, 'dg-hash': hash })`; if that returns `false`, it deletes any
    newly created artifact and throws `Error`.

#### 8. `src/draw.js` (Create)

* **Changes:** `drawPage(record, server, ui, consentFn)`: validates `server`
  via `validateServer(server)` (emitting a `ui.addToaster` error and returning
  on invalid URL/scheme). Skips blocks where `parse(text) === null`
  (incrementing `unchanged: M`) or `picture(items, block)?.props?.['dg-hash']`
  matches `await hash(text)`.
  If at least one block requires rendering on a non-loopback server, awaits
  `consentFn(origin)` (`-> Promise<boolean> | boolean`); if declined, emits
  `{ title: 'Diagrams as Code', message: 'Cancelled: consent declined.',
  dismissible: true }` and returns.
  Renders missing/outdated blocks with bounded concurrency of 3; halts
  remaining queued blocks on `err.status === 429` (counting halted blocks in
  `failed: K`).
  Refuses encoded HTML over 2 MiB as failed and counts payloads over 512 KiB
  as warnings; unsupported item or segment errors from `linesFromBlock` also
  count as failed.
  Emits one `ui.addToaster({ title: 'Diagrams as Code', message, dismissible:
  true })` at the end (including on 0-diagram pages) with `message` `"Drawn: N,
  converted: C, unchanged: M, failed: K"` (0.2.0 adds `converted`), appending `"; W warnings"` if `W > 0` and
  `"\nFirst error: <msg>"` if `K > 0`.

  Failed blocks keep their old picture and `dg-hash` when rendering fails.
  Before an existing picture changes, its `dg-hash` is cleared, so a failed
  change leaves the picture outdated for the draw command.

#### 9. `src/panel.js` and `src/panel.css` (Create)

* **Changes:** `mountPanel(panel, state)` mounts UI into `panel.getElement()`,
  calls `panel.setTitle('Diagrams as Code')`, and reads `activeRecord`,
  `krokiUrl`, `ui`, `events`, and `consentMemory` from `state`.
  If `activeRecord` is `null`, it shows `"Open a page to edit diagrams."` and
  disables **New diagram**, **Save**, **Preview**, `<select
  class="dg-select">`, and `<textarea class="dg-editor">`.
  Otherwise, it lists diagram blocks in tree order in `<select
  class="dg-select">` labeled `#${index + 1} ${type}` and auto-selects `#1`
  (or loads the **New diagram** starter `mermaid\ngraph LR\n  A --> B` into
  `<textarea class="dg-editor">` if 0 diagrams exist).
  If `linesFromBlock(selectedBlock)` returns `{ text: null, error }` on block
  load, the panel leaves `<textarea class="dg-editor">` empty, shows an inline
  error banner with `error`, and disables **Preview** and **Save** until
  switching blocks or clicking **New diagram**.
  Switching blocks or clicking **New diagram** with unsaved edits shows an
  inline **Discard** / **Stay** prompt.
  **Switch to current page** picks the first panel in `state.ui.getPanels()`
  where `p !== panel && p.getActiveRecord() !== null`, and is disabled when
  unsaved edits exist or no other panel has a record.
  Status line displays `validateServer(krokiUrl).origin` (wrapped in
  `try/catch`, showing an error banner if invalid).
  For non-loopback servers, an inline consent banner with **Allow** /
  **Decline** buttons stores `'1'` under `dg-consent:<origin>` in
  `localStorage` (falling back to `state.consentMemory` if `localStorage`
  throws; the plugin does not save declined consent) and gates all outbound
  Kroki requests.
  Auto-preview (800 ms) defaults to on after consent, with a toggle to switch
  it off and a **Preview** button for manual renders; selecting a block or
  toggling auto-preview on triggers a render when consent is granted, while
  `parse(text) === null` clears the preview silently without calling Kroki.
  Preview renders `<img class="dg-preview">` via `svgDataUri` and caches
  `{ hash, svg }`.
  The panel subscribes to `state.events.on('panel.closed', ...)` and
  `'panel.navigated'`, matching `ev.panel === panel || !el.isConnected` and
  cleaning up via `state.events.off(id)`.
  It aborts any in-flight preview `AbortController` on close, new typing, or
  block switch, and discards responses whose hash does not match the current
  normalized source.
  On **Save**, if `parse(text) === null`, it shows an inline error and stops
  without writing.
  For an existing block, it checks `getLineItems(false)` for `block.guid`; if
  missing, an inline prompt offers **Create new** / **Cancel**.
  Otherwise it loads `await block.getTreeContext()` and compares open-time
  `hash(text)` against live block hash (treating live segment errors as a
  conflict, also on a retry after a failed write), offering
  inline **Reload** / **Overwrite** on conflict.
  On **New diagram**, **Save** creates the block via `createBlock(record,
  text)`, refreshes the diagram list, and immediately binds the panel to the
  new `block.guid` before rendering or saving the artifact; for an existing
  block, it updates via `writeBlock`.
  If consent is declined, **Save** stops after writing the block; otherwise it
  reuses cached `{ hash, svg }` or calls `render`, checks `svgSizeCheck`
  (proceeding with a warning banner when `warn === true`, or refusing
  `savePicture` with an error banner and keeping the old picture when
  `overLimit === true`), and calls `savePicture`.
  The panel keeps the in-memory text buffer and old picture if `writeBlock` or
  rendering fails.
  In `panel.css`, the source and the preview are two equal flex columns with a
  200px basis. They wrap, so a narrow panel stacks the preview below
  `<textarea class="dg-editor">` whatever the window width.

#### 10. Unit Tests (Create)

* **Changes:** `test/source.test.js`, `test/kroki.test.js`,
  `test/page.test.js`, and `test/draw.test.js` using `node:test` with fakes
  for records, `ui`, and `fetch`.
  `source.test.js` covers type parsing (empty body, `\r\n`), `firstLineText`,
  nesting rebuild from `research/tests/t1-paste-tree.txt`, blank parent lines,
  `linkobj` (`segment.text.link`), 2-space tab handling, refused segments with
  1-based line numbers, `svgDataUri` selective escaping and data URL round trip / prolog stripping,
  and `svgSizeCheck`.
  `kroki.test.js` covers server URL validation, `AbortSignal` vs timeout,
  `err.status`, and error truncation.
  `page.test.js` covers tree-order `diagrams()`, flat/nested/non-`text`
  `writeBlock`, and `savePicture` (`title`, `parentItem`, `setMetaProperties`
  cleanup).
  `draw.test.js` covers hash-skip, concurrency 3, HTTP 429 halt, consent
  decline, segment errors, 0-diagram notice, empty-body skip, preserving old
  picture/`dg-hash` on render failure, and 512 KiB / 2 MiB limits.

#### 11. `test/live.mjs` (Create)

* **Changes:** reads server URL from `KROKI_URL` env or `plugin.json`
  `custom.krokiUrl`. Runs all 32 types using samples adapted from
  `research/tests/t11-kroki-types.py`, with updated minimal samples for
  `structurizr` (multi-line DSL with `\n`: `workspace {\n model {\n u =
  person "U"\n s = softwareSystem "S"\n u -> s "uses"\n }\n views {\n
  systemContext s "k" {\n include *\n autolayout\n }\n }\n}`) and `symbolator`
  (`entity demo is port (a : in std_logic; y : out std_logic); end entity;`)
  to replace the payloads that returned 400 in
  `research/tests/t11-kroki-types.py`. Reports 503 helper outages (such as
  `diagramsnet`) separately from 4xx/other failures.

#### 12. `test/app.mjs` (Create)

* **Changes:** attaches to the desktop app over port 9222 using `attach()` from
  `test/cdp.mjs` and DOM selectors from
  `research/tests/t10-write-and-panel.mjs` (preview-draft UI flow, never
  calling `window.refreshPlugin`, handling `window.confirm` via CDP
  `Page.handleJavaScriptDialog` or pre-seeded `localStorage`). Creates its own
  page, verifies browser CORS to `kroki.io`, verifies `createLineItem`
  preserves leading spaces and markdown prefixes, verifies top-level
  `getLineItems(false)` order, triggers both commands via `Ctrl+P` command
  palette, asserts source lines, artifact iframe `sandbox` / CSP / expanded
  height (> 0px), large artifact storage (> 512 KiB encoded HTML), and `dg-src` /
  `dg-hash` properties, then moves the page to Trash and discards the preview
  draft. It does not test duplication: Thymer's `editor.duplicateLine` copies
  `dg-src` and `dg-hash` to the new artifact line (verified on desktop 1.0.20),
  and it is reachable only through a user key binding.

#### 13. `README.md`, `LICENSE` (Create), `.gitignore` (Modify)

* **Changes:** `README.md` documents usage, type names, sending diagram source
  to the configured Kroki server, how to set `custom.krokiUrl`, unsupported
  inline segment types, and collapsed artifact lines. `LICENSE` is MIT.
  `.gitignore` keeps `.beads/`, `.agents/`, `.codex/`, `.claude/`,
  `node_modules/`, and `package-lock.json` out of Git.

#### 14. `dist/plugin.js` (Create, generated)

* **Changes:** committed because Thymer installs from the repository and does
  not build. `npm run check:dist` fails if it differs from a fresh build.

### Verification Plan

* **Build:** `npm run build` and `npm run check:dist`.
* **Unit tests:** `npm test`, written before the code they test.
* **Service:** `npm run test:live` before a release.
* **In the app:** `node test/app.mjs` before a release.
* **Phone:** manual check creating and viewing a diagram (Beads ticket
  `tdg-qgd`).
