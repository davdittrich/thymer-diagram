# Diagrams as Code for Thymer

A Thymer plugin that turns diagram text into a picture. A standard Thymer code
block holds the Kroki type on line 1 and the diagram source below it; the
plugin sends the source to a Kroki server, which draws it, and the plugin
saves the SVG in an HTML artifact line directly under the block. A side panel
lets you create and edit diagrams by typing, with live preview, so Thymer's
auto-formatting never touches your diagram text.

## Privacy

Sending diagram text to a remote Kroki server moves that text outside your
end-to-end encrypted workspace. The plugin only sends source when you draw,
save, or preview, and only to the configured server. For non-local servers it
asks for consent once per server origin before the first request. A self-hosted
Kroki server on your own machine keeps everything local; rendering while
offline is not supported.

## Setup

1. In Thymer, add a plugin from this GitHub repository (the
   `thymer-plugin.json` manifest points at `plugin.json` and `dist/plugin.js`).
2. Optionally set the server in the plugin configuration:
   `custom.krokiUrl` (default `https://kroki.io`; any `https:` host, or
   `http:` only on `localhost`, `127.0.0.1`, or `[::1]`).

The committed `dist/plugin.js` is the release bundle; Thymer installs without
building. Rebuild it with `npm run build` after changing anything under `src/`
and commit the result (`npm run check:dist` fails when it is stale).

## Usage

* **Draw diagrams on this page** renders every diagram code block on the open
  page that has no picture or an outdated one, and leaves existing up-to-date
  pictures untouched. Failed blocks keep their old picture.
* **Edit diagrams on this page** opens a side panel to browse the page's
  diagrams, preview them while you type, and save edits into the same block
  and artifact line.
* To write a diagram by hand, add an unstyled code block whose first line is a
  Kroki type name (case and surrounding spaces do not matter), then the
  diagram source. Paste-friendly: Thymer turns pasted indentation into nested
  lines; drawing restores them at two spaces per level (the original indent
  width is lost).

A new artifact line starts **collapsed**; expand it to see the picture. It
stays expanded on that device.

## Diagram types

The plugin supports all 32 Kroki types, subject to server helper availability:

```text
actdiag     blockdiag   bpmn        bytefield   c4plantuml  d2          dbml
diagramsnet ditaa       dot         erd         excalidraw  goat        graphviz
lini        mermaid     nomnoml     nwdiag      packetdiag  pikchr      plantuml
rackdiag    seqdiag     structurizr svgbob      symbolator  tikz        umlet
vega        vegalite    wavedrom    wireviz
```

## Limits and known behavior

* Diagram lines may hold only textual parts: plain text, code, bold, italic,
  hashtags and links. A line with a mention, reference, date/time tag, or inline
  icon makes the plugin refuse the whole diagram. The error names that line.
* Encoded artifact HTML over 512 KiB draws a warning; over 2 MiB the plugin
  refuses to save it and keeps the old picture. Thymer's own limit is 30 MiB
  (measured on desktop 1.0.20).
* Pictures have a white background; dark-mode backgrounds are not supported.
* There is no math type: write a TikZ diagram for a formula.
* The block you opened is the only one Save changes, and only on **Save**.

## Development

```sh
npm install        # esbuild + chrome-remote-interface (dev only)
npm test           # unit tests (node:test, no network)
npm run build      # bundle src/plugin.js to dist/plugin.js
npm run check:dist # fail if the committed bundle is stale
npm run test:live  # draw one sample of every type against a real Kroki server
node test/app.mjs  # end-to-end checks inside the Thymer desktop app (port 9222)
```

Design: `docs/designs/diagrams-as-code.md`. Research probes: `research/tests/`.

## License

MIT — see [LICENSE](LICENSE).