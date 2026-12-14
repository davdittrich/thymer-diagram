var plugins = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __name = (target, value) => __defProp(target, "name", { value, configurable: true });
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/plugin.js
  var plugin_exports = {};
  __export(plugin_exports, {
    Plugin: () => Plugin
  });

  // src/source.js
  var TYPES = [
    "actdiag",
    "blockdiag",
    "bpmn",
    "bytefield",
    "c4plantuml",
    "d2",
    "dbml",
    "diagramsnet",
    "ditaa",
    "dot",
    "erd",
    "excalidraw",
    "goat",
    "graphviz",
    "lini",
    "mermaid",
    "nomnoml",
    "nwdiag",
    "packetdiag",
    "pikchr",
    "plantuml",
    "rackdiag",
    "seqdiag",
    "structurizr",
    "svgbob",
    "symbolator",
    "tikz",
    "umlet",
    "vega",
    "vegalite",
    "wavedrom",
    "wireviz"
  ];
  var TEXT_SEGMENTS = /* @__PURE__ */ new Set(["text", "code", "bold", "italic", "hashtag", "link"]);
  function normalize(text) {
    return text.replace(/\r\n/g, "\n").replace(/\t/g, "  ");
  }
  __name(normalize, "normalize");
  function segmentText(segments) {
    if (segments === null || segments === void 0 || segments.length === 0) return "";
    let out = "";
    for (const seg of segments) {
      if (TEXT_SEGMENTS.has(seg.type)) out += seg.text ?? "";
      else if (seg.type === "linkobj") out += seg.text?.link ?? "";
      else return null;
    }
    return out;
  }
  __name(segmentText, "segmentText");
  function firstLineText(block) {
    const line = block.children?.[0];
    if (!line || line.type !== "text") return "";
    const text = segmentText(line.segments);
    if (text === null) return "";
    return text.trim().toLowerCase();
  }
  __name(firstLineText, "firstLineText");
  function parse(text) {
    const lines = normalize(text).split("\n");
    const type = lines[0].trim().toLowerCase();
    if (!TYPES.includes(type)) return null;
    const body = lines.slice(1).join("\n");
    if (!body.trim()) return null;
    return { type, body };
  }
  __name(parse, "parse");
  function linesFromBlock(block) {
    const emitted = [];
    const walk = /* @__PURE__ */ __name((item, depth) => {
      if (item.type !== "text") {
        throw unsupported(item.type || "unknown", emitted.length + 1);
      }
      const raw = segmentText(item.segments);
      if (raw === null) throw unsupported(segmentTypeAt(item), emitted.length + 1);
      emitted.push(raw.trim() === "" ? "" : "  ".repeat(depth) + raw);
      for (const child of item.children ?? []) walk(child, depth + 1);
    }, "walk");
    try {
      for (const child of block.children ?? []) walk(child, 0);
      return { text: emitted.join("\n") };
    } catch (err) {
      return { text: null, error: err.message };
    }
  }
  __name(linesFromBlock, "linesFromBlock");
  function unsupported(type, line) {
    const err = new Error(`Line ${line}: unsupported ${type}`);
    err.segmentType = type;
    return err;
  }
  __name(unsupported, "unsupported");
  function segmentTypeAt(item) {
    for (const seg of item.segments ?? []) {
      if (!TEXT_SEGMENTS.has(seg.type) && seg.type !== "linkobj") return seg.type || "unknown";
    }
    return "unknown";
  }
  __name(segmentTypeAt, "segmentTypeAt");
  async function hash(text) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalize(text)));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  __name(hash, "hash");
  function svgDataUri(svg) {
    const stripped = svg.replace(/^\s*<\?xml[^>]*\?>\s*/, "");
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stripped)}`;
  }
  __name(svgDataUri, "svgDataUri");
  function artifactHtml(svg) {
    return `<img src="${svgDataUri(svg)}" style="max-width:100%;height:auto;display:block;background:#fff;">`;
  }
  __name(artifactHtml, "artifactHtml");

  // src/kroki.js
  var LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]"]);
  function validateServer(server) {
    let url;
    try {
      url = new URL(String(server ?? "").replace(/\/+$/, ""));
    } catch {
      throw new Error("invalid Kroki server URL");
    }
    if (url.search || url.hash || url.username || url.password) {
      throw new Error("Kroki server URL must not contain a query, fragment, or credentials");
    }
    const loopback = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
    if (url.protocol !== "https:" && !loopback) {
      throw new Error("Kroki server must use https, or http on localhost");
    }
    return url;
  }
  __name(validateServer, "validateServer");
  async function render(server, type, body, signal) {
    const base = validateServer(server).href.replace(/\/+$/, "");
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 3e4);
    let res;
    try {
      res = await fetch(`${base}/${type}/svg`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body,
        signal: AbortSignal.any([timeout.signal, signal].filter(Boolean))
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      const wrapped = new Error("cannot reach server");
      wrapped.cause = err;
      throw wrapped;
    } finally {
      clearTimeout(timer);
    }
    if (res.status !== 200) {
      const text = await res.text().catch(() => "");
      const detail = text.trim().split("\n").slice(0, 5).join("\n");
      const err = new Error(`Kroki server returned ${res.status}${detail ? `
${detail}` : ""}`);
      err.status = res.status;
      throw err;
    }
    const svg = await res.text();
    const contentType = res.headers?.get?.("content-type") ?? "";
    if (!contentType.includes("svg") && !svg.trim().slice(0, 512).includes("<svg")) {
      throw new Error("server returned non-SVG response");
    }
    return svg;
  }
  __name(render, "render");

  // src/page.js
  async function diagrams(record) {
    const items = await record.getLineItems(false);
    const childrenByParent = /* @__PURE__ */ new Map();
    for (const item of items) {
      if (!item.parent_guid || item.parent_guid === record.guid) continue;
      const list = childrenByParent.get(item.parent_guid) ?? [];
      list.push(item);
      childrenByParent.set(item.parent_guid, list);
    }
    const top = items.filter((item) => !item.parent_guid || item.parent_guid === record.guid);
    const found = [];
    const visit = /* @__PURE__ */ __name(async (item) => {
      if (item.type === "block" && !item.getBlockStyle()) {
        await item.getTreeContext();
        if (TYPES.includes(firstLineText(item))) found.push(item);
      }
      for (const child of childrenByParent.get(item.guid) ?? []) await visit(child);
    }, "visit");
    for (const item of top) await visit(item);
    return found;
  }
  __name(diagrams, "diagrams");
  function picture(items, block) {
    const matches = items.filter(
      (item) => item.type === "artifact" && item.props?.["dg-src"] === block.guid
    );
    return matches.find((item) => item.parent_guid === block.parent_guid) ?? matches[0];
  }
  __name(picture, "picture");
  async function savePicture(record, block, type, html, hash2) {
    const existing = picture(await record.getLineItems(false), block);
    if (existing) {
      const updated = await existing.updateArtifact({ html, title: type });
      if (!updated) throw new Error("could not update the artifact");
      const ok2 = await existing.setMetaProperties({ "dg-src": block.guid, "dg-hash": hash2 });
      if (!ok2) throw new Error("could not set artifact properties");
      return existing;
    }
    const parent = block.parent_guid && block.parent_guid !== record.guid ? await block.getParent() : null;
    const created = await record.createArtifact(parent === record ? null : parent, block, { title: type, html });
    if (!created) throw new Error("could not create the artifact");
    const ok = await created.setMetaProperties({ "dg-src": block.guid, "dg-hash": hash2 });
    if (!ok) {
      await created.delete();
      throw new Error("could not set artifact properties");
    }
    return created;
  }
  __name(savePicture, "savePicture");

  // src/draw.js
  async function drawPage(record, server, ui) {
    try {
      validateServer(server);
    } catch (err) {
      ui.addToaster({ title: "Diagrams as Code", message: err.message, dismissible: true });
      return;
    }
    const blocks = await diagrams(record);
    const items = await record.getLineItems(false);
    let drawn = 0;
    let unchanged = 0;
    let failed = 0;
    let firstError = null;
    for (const block of blocks) {
      try {
        const { text, error } = linesFromBlock(block);
        if (error) throw new Error(error);
        const parsed = parse(text);
        if (!parsed) {
          unchanged += 1;
          continue;
        }
        const sourceHash = await hash(text);
        if (picture(items, block)?.props?.["dg-hash"] === sourceHash) {
          unchanged += 1;
          continue;
        }
        const svg = await render(server, parsed.type, parsed.body);
        await savePicture(record, block, parsed.type, artifactHtml(svg), sourceHash);
        drawn += 1;
      } catch (err) {
        failed += 1;
        firstError ??= err.message;
      }
    }
    let message = `Drawn: ${drawn}, unchanged: ${unchanged}, failed: ${failed}`;
    if (failed > 0) message += `
First error: ${firstError}`;
    ui.addToaster({ title: "Diagrams as Code", message, dismissible: true });
  }
  __name(drawPage, "drawPage");

  // src/plugin.js
  var Plugin = class extends AppPlugin {
    static {
      __name(this, "Plugin");
    }
    onLoad() {
      const krokiUrl = /* @__PURE__ */ __name(() => this.getConfiguration().custom?.krokiUrl || "https://kroki.io", "krokiUrl");
      this.ui.addCommandPaletteCommand({
        label: "Draw diagrams on this page",
        icon: "ti-sitemap",
        onSelected: /* @__PURE__ */ __name(async () => {
          const record = this.ui.getActivePanel()?.getActiveRecord();
          if (!record) {
            this.ui.addToaster({
              title: "Diagrams as Code",
              message: "Open a page first.",
              dismissible: true
            });
            return;
          }
          await drawPage(record, krokiUrl(), this.ui);
        }, "onSelected")
      });
    }
  };
  return __toCommonJS(plugin_exports);
})();
