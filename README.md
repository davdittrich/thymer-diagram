# Diagrams as code for Thymer with Kroki

Diagrams as Code is a [Thymer](https://thymer.com) plugin that draws diagrams
from text. Each diagram is one collapsed line on the page: expand it to see the
picture. The diagram source sits hidden inside that line and opens only in a
side panel, with a live preview, where you write and edit it. The plugin sends
the source to a [Kroki](https://kroki.io) server and saves the SVG it gets back
as the picture.

- Supports all 32 Kroki types. Examples are Mermaid, PlantUML, Graphviz and D2.
- Three ways to start a diagram: the `!diagram` line command, **New diagram** in
  the editor panel, or a code block that you convert with **Draw diagrams on
  this page**.
- **Edit diagrams on this page** opens a panel with a source editor and a
  preview that updates 0.8 seconds after you stop typing.
- **Draw diagrams on this page** turns each code block that names a Kroki type
  into a picture line, then deletes the block. It also redraws a picture whose
  source changed.
- One line per diagram. The source does not show on the page and is not found
  by page search.
- Asks once per server before it sends anything. A Kroki server on your own
  machine needs no consent and keeps everything local.

It runs in the Thymer desktop app (tested with 1.0.20). With version 0.3.0 the
line commands, the editor panel and the consent banner were also checked in the
web app. The mobile app is not tested.
Plugin ID: `davdittrich.diagrams-as-code`. Version: 0.3.0.
License: [MIT](LICENSE).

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

To update, select **Check for updates** in the same panel. It installs the
version that the manifest names. The
[releases page](https://github.com/davdittrich/thymer-diagram/releases) lists
the tagged versions and what changed in them.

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

## Quick start

This path takes you from a fresh install to a drawn diagram. It uses the public
`https://kroki.io` server.

1. Open a page in Thymer and click an empty note line.
2. Type `!diagram mermaid` and press Enter. The command line disappears and the
   diagram panel opens beside the page. Its editor starts with `mermaid`.
3. Write the diagram under that line, for example:

   ```text
   mermaid
   flowchart LR
     idea --> draft --> published
   ```

4. The first time you use a server, the panel shows a banner, "Send diagram
   text to https://kroki.io?". Select **Allow**. The preview appears 0.8
   seconds after you stop typing.
5. Select **Save**. The plugin draws the picture and adds the diagram to the
   page, where the command line was. Expand the line to see the picture.

Save refuses a diagram that has a type line but no body, so write at least one
line under the type.

## Start a diagram

You can start a diagram in three ways. All three end in the same kind of page
line: one collapsed picture that holds its source.

### With a line command

Type `!diagram` on a note line and press Enter at the end of the line. The
panel opens with the Mermaid example. Type `!diagram TYPE` instead, for example
`!diagram d2`, and the panel opens with only `TYPE` on its first line. Write the
body yourself, then select **Save**. Nothing is drawn or sent to a Kroki server
until you edit the text or select **Preview** or **Save**.

The [line commands](#line-commands) section lists every command and what
happens when you mistype one.

### With the panel

Run **Edit diagrams on this page** from the command palette. The panel lists
the diagrams of the open page. A page with no diagram opens straight into a new
one that holds the Mermaid example. Otherwise select **New diagram** to start
from the same example. Edit the source, then select **Save**.

### With a code block

Type an unstyled code block yourself. Put a Kroki type name on line 1 (case and
surrounding spaces do not matter) and the diagram source below it:

```text
mermaid
flowchart LR
  idea --> draft --> published
```

Then run **Draw diagrams on this page** from the command palette, or type
`!diagram-draw` on its own line. The plugin replaces the block with one
collapsed picture line and keeps your source inside it. Expand the line to see
the picture; it stays expanded on that device. To change the source later, open
the panel: the page no longer holds it as text.

Diagrams from version 0.1.0 (a code block plus a picture below it) convert the
same way, and the picture stays as it is.

Thymer turns pasted indentation into nested lines. Drawing restores them at two
spaces per level, so the original indent width is lost.

### Where a new diagram lands

- From **Save** in the panel (after **New diagram**, or after **Edit diagrams on
  this page**): after the note line you last clicked or typed in. The line that
  holds the caret when the panel opens counts. If you never clicked or typed in
  a note line, the diagram goes to the top of the page.
- After `!diagram`: where the command line was. The plugin deletes the command
  line. If indented lines sit under it, Thymer cannot delete it, so the plugin
  empties it instead and the diagram goes right after it. If you click or type
  in another note line before you select **Save**, the diagram goes after that
  line.
- After **Draw diagrams on this page**: the picture line takes the place of the
  code block.

A diagram that already exists stays where it is when you save changes to it.

## Write the source

Line 1 of the source names the type. The lines below it hold the diagram. The
panel and **Draw** read both the same way.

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

### Commands in the palette

| Command | What it does |
| --- | --- |
| `Draw diagrams on this page` | Converts each diagram code block into a picture line and deletes the block. Redraws a picture whose source changed. Failed diagrams keep their old picture. |
| `Edit diagrams on this page` | Opens the diagram panel. |

Both commands act on the page you have open. With no page open they show the
message "Open a page first." When **Draw** finishes, it reports counts, for
example "Drawn: 1, converted: 0, unchanged: 2, failed: 0". After a failure the
message adds the first error.

### Line commands

Type a command on its own line in a note and press Enter at the end of the
line. The line must hold only the command, with plain text and no mention,
link or other styling around it. Line commands come from a protocol that other
plugins share. A lone `!` plus Enter lists every line command of every plugin
that uses it, so you also see commands of other plugins there. Selecting one
from the list writes it into the line; press Enter again to run it.

| Line command | What it does |
| --- | --- |
| `!diagram` | Opens the panel with the Mermaid example. |
| `!diagram TYPE` | Opens the panel with `TYPE` on its first line, for example `!diagram d2`. `TYPE` is any Kroki type the plugin lists; case does not matter. You write the body before you save. |
| `!diagram-draw` | Runs **Draw diagrams on this page** for the page that holds the line. |

The command line goes away when the command runs. If the line has indented
lines under it, Thymer cannot delete it, so the plugin empties it instead. If
you edit the line between the Enter and the change, the plugin leaves it alone
and shows "The line changed; run the command again." Press Enter again to run
it.

An unknown type leaves the line as it is. A message names the valid forms, for
example `!diagram mermaid`. Fix the type and press Enter again.

`!diagram-draw` behaves like the palette command. It asks for consent with a
confirm dialog when a picture needs a render, and it shows the same counts when
it ends. If another plugin already holds the name `!diagram` or `!diagram-draw`,
the plugin shows a message that the command could not be registered, and that
command does not work.

### The panel

Open the panel with **Edit diagrams on this page**, or let a line command open
it. The status line at the top shows the Kroki server. Controls, top to bottom:

- The list at the top picks a diagram of the page. Each entry shows a number and
  the type, such as `#1 mermaid`.
- The text area is the source editor. Line 1 is the type.
- **New diagram** starts a diagram from the Mermaid example.
- **Preview** draws the preview at once.
- **Auto-preview**, on by default, redraws the preview 0.8 seconds after you
  stop typing, once consent is given.
- **Save** stores your source and the picture.
- **Switch to current page** points the panel at the page you have open in
  another panel.

A page may hold code blocks that name a Kroki type. The panel does not list
them. It shows a hint, "Run Draw to convert N code block(s)", and **Draw
diagrams on this page** converts them.

**Save** draws the picture first. If the drawing fails, nothing changes. Then it
stores your source and replaces the picture in the same line. If the picture
update fails after that, your source stays stored and the picture counts as
outdated until the next **Draw**. **Save** needs consent for the server; if you
have not given it, nothing is saved and your text stays in the editor. Only the
open diagram changes on **Save**.

The panel stops and asks when:

- the diagram changed on the page since you opened it (another panel or device):
  choose **Reload** or **Overwrite**;
- the diagram line was deleted: choose **Create new** or **Cancel**;
- you switch diagram or start a new one with unsaved edits: choose **Discard**
  or **Stay**.

## Privacy

Rendering sends diagram text to a Kroki server. That text leaves your
end-to-end encrypted workspace. Everything else stays where it is.

The plugin sends a request only when you draw, preview or save, and only to the
configured server. The first request to a server asks for your consent.
**Draw diagrams on this page** and `!diagram-draw` ask with a confirm dialog,
and the panel shows an **Allow** and **Decline** banner. The answer **Allow** is
remembered per server address in `localStorage` (`dg-consent:<origin>`).
**Decline** is never stored. A server on `localhost` needs no consent. Typing
`!diagram` or `!diagram TYPE` sends nothing.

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
- The mobile app is not tested.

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
modules, and `research/` holds the probes behind it. The line commands come from
the `thymer-line-commands` package, which the build bundles into
`dist/plugin.js`.

`node test/app.mjs` needs the desktop app started with
`--remote-debugging-port=9222` and closed of other work, because it loads a draft
plugin and creates a scratch page.

## License

[MIT](LICENSE).
