# Diagrams as code for Thymer with Kroki

Diagrams as Code is a [Thymer](https://thymer.com) plugin that draws diagrams
from text. Each diagram is one collapsed line on the page: expand it to see the
picture. The diagram source sits hidden inside that line and opens only in a
side panel, with a live preview, where you write and edit it. The plugin sends
the source to a [Kroki](https://kroki.io) server and saves the SVG it gets back
as the picture.

- Supports all 32 Kroki types. Examples are Mermaid, PlantUML, Graphviz and D2.
- **Edit diagrams on this page** opens a panel with a source editor and a
  preview that updates 0.8 seconds after you stop typing.
- **Draw diagrams on this page** turns each code block that names a Kroki type
  into a picture line, then deletes the block. It also redraws a picture whose
  source changed.
- One line per diagram. The source does not show on the page and is not found
  by page search.
- Asks once per server before it sends anything. A Kroki server on your own
  machine needs no consent and keeps everything local.

It runs in the Thymer desktop app (tested with 1.0.20). The web app and the
mobile app are not tested.
Plugin ID: `davdittrich.diagrams-as-code`. License: [MIT](LICENSE).

## Requirements

- A Thymer workspace where you can add plugins.
- A network route to a Kroki server: the public `https://kroki.io` or your own.

## Install

A plugin runs with your access to the workspace, so read the code before you
install it. The easiest route is the GitHub address. Thymer reads the manifest
[`thymer-plugin.json`](thymer-plugin.json) and fetches the built files from this
repository.

### From GitHub (recommended)

1. In Thymer, open the **Plugins** panel.
2. On the **Global Plugins** tab, open **Add plugin** and select
   **Install from URL**.
3. Paste `https://github.com/davdittrich/thymer-diagram`.
4. Select **Load Plugin**, review the details, then select **Install**.

To update, select **Check for updates** in the same panel. Each
[release](https://github.com/davdittrich/thymer-diagram/releases) lists what
changed.

### From the source

Use this route to run your own changes or to pin the code you reviewed.

1. In Thymer, open **Plugins**. Select **Add plugin**, then **Create a plugin**.
2. Paste these files into the code editor:

   | File | Paste into |
   | --- | --- |
   | `dist/plugin.js` | Custom Code |
   | `plugin.json` | Configuration |

3. Select **Preview**, then **Save**.

Paste `dist/plugin.js`, not the files under `src/`. The committed bundle is the
release build. If you change the source, run `npm install` and `npm run build`
first (Node 22.15 or later).

## Configuration

The plugin has one setting, `custom.krokiUrl` in the plugin configuration. It
defaults to `https://kroki.io`. The value must be an `https:` address, or an
`http:` address on `localhost`, `127.0.0.1` or `[::1]`. An address with
credentials, a query or a fragment is refused.

```json
{ "custom": { "krokiUrl": "http://localhost:8000" } }
```

## Write a diagram

In the panel, select **New diagram**, write the source and select **Save**. Or
type an unstyled code block yourself. Put a Kroki type name on line 1 (case and
surrounding spaces do not matter) and the diagram source below it:

```text
mermaid
flowchart LR
  idea --> draft --> published
```

Then run **Draw diagrams on this page**. The plugin replaces the block with one
collapsed picture line and keeps your source inside it. Expand the line to see
the picture; it stays expanded on that device. To change the source later, open
the panel: the page no longer holds it as text.

Diagrams from version 0.1.0 (a code block plus a picture below it) convert the
same way, and the picture stays as it is.

Thymer turns pasted indentation into nested lines. Drawing restores them at two
spaces per level, so the original indent width is lost.

The 32 types are:

```text
actdiag     blockdiag   bpmn        bytefield   c4plantuml  d2          dbml
diagramsnet ditaa       dot         erd         excalidraw  goat        graphviz
lini        mermaid     nomnoml     nwdiag      packetdiag  pikchr      plantuml
rackdiag    seqdiag     structurizr svgbob      symbolator  tikz        umlet
vega        vegalite    wavedrom    wireviz
```

Whether a type works depends on the Kroki server. A server can leave out a
helper, and a helper can be down. The public `diagramsnet` helper returned a
503 during testing.

## Use

| Command | What it does |
| --- | --- |
| `Draw diagrams on this page` | Converts each diagram code block into a picture line and deletes the block. Redraws a picture whose source changed. Failed diagrams keep their old picture. |
| `Edit diagrams on this page` | Opens the diagram panel. |

### Line commands

Type a command on its own line in a note and press Enter. The line must hold
only the command. A lone `!` plus Enter lists every line command of every
plugin that uses the shared protocol.

| Line command | What it does |
| --- | --- |
| `!diagram` | Opens the panel with the Mermaid example. |
| `!diagram TYPE` | Opens the panel with `TYPE` on its first line, for example `!diagram d2`. `TYPE` is any Kroki type the plugin lists; case does not matter. An unknown type leaves the line as it is and shows the valid form, so you can fix it and press Enter again. |
| `!diagram-draw` | Runs **Draw diagrams on this page** for this page. |

The command line goes away when the command runs. If the line has indented
lines under it, Thymer cannot delete it, so the plugin empties it instead. The
new diagram lands where the command line was. Nothing is drawn or sent to a
Kroki server until you edit the text or select **Preview** or **Save**. If you edit the line
between the Enter and the change, the plugin leaves it alone and asks you to
run the command again.

In the panel, pick a diagram from the list, edit its source and select
**Preview** or **Save**. **New diagram** starts a block from a small example.
**Auto-preview** redraws the preview 0.8 seconds after you stop typing, once
consent is given.

**Save** draws the picture first. If the drawing fails, nothing changes. Then it
stores your source and replaces the picture in the same line. If the picture
update fails after that, your source stays stored and the picture counts as
outdated until the next **Draw**. **Save** needs consent for the server; if you
have not given it, nothing is saved and your text stays in the editor. The panel
stops and asks when:

- the diagram changed on the page since you opened it (another panel or device):
  choose **Reload** or **Overwrite**;
- the diagram line was deleted: choose **Create new** or **Cancel**;
- you switch diagram or start a new one with unsaved edits: choose **Discard**
  or **Stay**.

**Switch to current page** points the panel at the page you have open in another
panel.

## Privacy

Rendering sends diagram text to a Kroki server. That text leaves your
end-to-end encrypted workspace. Everything else stays where it is.

The plugin sends a request only when you draw, preview or save, and only to the
configured server. The first request to a server asks for your consent. **Draw
diagrams on this page** asks with a confirm dialog, and the panel shows an
**Allow** and **Decline** banner. The answer **Allow** is remembered per server
address in `localStorage` (`dg-consent:<origin>`). **Decline** is never stored.
A server on `localhost` needs no consent.

| Request | When | What it holds |
| --- | --- | --- |
| `POST <server>/<type>/svg` | You draw, preview or save | The diagram source below line 1, as plain text. No credentials and no other page content. |

As with any web request, the server also sees your IP address and the address of
your Thymer workspace. The public `kroki.io` is a third-party service, so read
its terms before you send anything private. To keep every diagram on your
machine, run your own Kroki server and set `custom.krokiUrl`. Rendering offline
is not supported.

## Known limits

- A diagram line may hold plain text, code, bold, italic, hashtags and links. A
  line with a mention, reference, date tag or inline icon makes the plugin refuse
  the whole diagram. The error names the line.
- A picture over 512 KiB draws a warning. A picture over 2 MiB is not saved, and
  the old picture stays. Thymer's own limit is 30 MiB (measured on desktop
  1.0.20).
- A request that takes longer than 30 seconds fails. **Draw diagrams on this
  page** retries a block once after a 502, 503 or 504 reply or a network error,
  and stops queueing new blocks after a 429 reply.
- Pictures have a white background. Dark mode is not supported.
- There is no math type. Use TikZ for a formula.
- The source lives in a property of the picture line. Page search does not find
  it, and you edit it only in the panel. Another plugin can read the property.
  Thymer stored a 4.75 MB source without loss in testing; real diagrams are far
  smaller.
- A duplicated picture line keeps its own copy of the source and works on its own.
  If you duplicated a 0.1.0 pair, the copied picture stays a plain picture.
- A page may hold code blocks that name a Kroki type. The panel does not list
  them and shows a hint; **Draw diagrams on this page** converts them.
- Only the open diagram changes on **Save**.

## Development

Run `npm install`, then:

```sh
npm test            # unit tests (node:test, no network); runs check:dist first
npm run build       # bundle src/plugin.js into dist/plugin.js
npm run check:dist  # fail if the committed bundle is stale
npm run test:live   # draw a sample of every type against a real Kroki server
node test/app.mjs   # end-to-end checks in the Thymer desktop app (port 9222)
```

Node 22.15 or later. Rebuild `dist/plugin.js` in the same commit as any change
under `src/`. The [design](docs/designs/diagrams-as-code.md) describes the
modules, and `research/` holds the probes behind it.

`node test/app.mjs` needs the desktop app started with
`--remote-debugging-port=9222` and closed of other work, because it loads a draft
plugin and creates a scratch page.

## License

[MIT](LICENSE).
