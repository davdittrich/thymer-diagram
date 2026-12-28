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

  // node_modules/thymer-line-commands/linecommands.js
  var VERSION = 2;
  var registry = /* @__PURE__ */ __name(() => (
    /** @type {Registry} */
    /** @type {any} */
    globalThis[Symbol.for("thymer.lineCommands")]
  ), "registry");
  var LINE = /^!(?:([a-z][a-z0-9-]*)(?: (.*))?)?$/;
  var NAME = /^[a-z][a-z0-9-]*$/;
  var NOT_TYPED = /* @__PURE__ */ new Set(["transclusion", "ref", "query", "image", "file", "media", "artifact", "table", "table-row", "table-cell", "app", "gplugin", "document", "error"]);
  var CLAIM_MS = 1e4;
  function parse(segments) {
    if (!Array.isArray(segments)) return null;
    let text = "";
    for (const s of segments) {
      if (s?.type !== "text") return null;
      text += String(s.text ?? "");
    }
    const m = LINE.exec(text);
    return m ? { name: m[1] ?? null, args: (m[2] ?? "").trim() } : null;
  }
  __name(parse, "parse");
  var live = /* @__PURE__ */ __name((reg, c, asker) => Boolean(c && !c.gone && reg.copies.get(c.plugin) === c && c.workspace === asker.workspace), "live");
  function prune(claimed, now) {
    for (const [guid, end] of claimed) {
      if (end === Infinity) continue;
      if (now - end > CLAIM_MS) claimed.delete(guid);
      else break;
    }
  }
  __name(prune, "prune");
  async function handle(ev, copy) {
    const reg = registry();
    const guid = ev.lineItemGuid;
    if (!ev.source?.isLocal || !guid || !live(reg, copy, copy)) return;
    const e = (
      /** @type {any} */
      ev
    );
    if (e.type != null && NOT_TYPED.has(e.type)) return;
    prune(reg.claimed, performance.now());
    if (reg.claimed.has(guid)) return;
    reg.claimed.set(guid, Infinity);
    try {
      const at = e.afterGuid ?? e.parentGuid;
      if (!at) return;
      for (const c of reg.copies.values()) {
        if (!c.isHidden || !live(reg, c, copy)) continue;
        try {
          if (c.isHidden(ev.collectionGuid ?? null)) return;
        } catch {
        }
      }
      const line = await copy.data.getLineItem(at);
      await reg.handler?.act(
        ev,
        /** @type {PluginLineItem} */
        line,
        copy
      );
    } finally {
      reg.claimed.set(guid, performance.now());
    }
  }
  __name(handle, "handle");
  function closeList(reg) {
    const list = reg.list;
    reg.list = null;
    try {
      list?.dropdown.destroy();
    } catch {
    }
  }
  __name(closeList, "closeList");
  function pick(list, cmd, snap) {
    const reg = registry();
    if (reg.list !== list) return Promise.resolve();
    closeList(reg);
    return Promise.resolve().then(async () => {
      const copy = cmd.copy;
      const fresh = copy && await copy.data.getLineItem(snap.guid);
      if (!copy || !fresh || fresh.record?.guid !== snap.recordGuid) return;
      if (reg.commands.get(cmd.name)?.copy !== copy || !live(reg, copy, list.copy)) return;
      await copy.write(snap.guid, `!${cmd.name}`, snap.segments);
    }).catch(() => {
    });
  }
  __name(pick, "pick");
  function openList(reg, line, copy) {
    const commands = [...reg.commands.values()].filter((c) => live(reg, c.copy, copy));
    const owner = live(reg, copy, copy) ? copy : reg.copies.get(copy.plugin);
    if (!commands.length || !owner || !live(reg, owner, copy)) return;
    const attachedTo = owner.ui.getActivePanel()?.getElement();
    if (!attachedTo) return;
    closeList(reg);
    const snap = { guid: line.guid, recordGuid: line.record?.guid, segments: JSON.parse(JSON.stringify(line.segments)) };
    const list = { dropdown: (
      /** @type {any} */
      null
    ), copy: owner };
    list.dropdown = owner.ui.createDropdown({
      attachedTo,
      options: commands.map((c) => ({ label: `!${c.name}: ${c.description}`, onSelected: /* @__PURE__ */ __name(() => pick(list, c, snap), "onSelected") }))
    });
    reg.list = list;
  }
  __name(openList, "openList");
  async function act(ev, line, copy) {
    const reg = registry();
    if (!line) return;
    if (ev.recordGuid && line.record?.guid !== ev.recordGuid) return;
    const cmd = parse(line.segments);
    if (!cmd) return;
    if (!cmd.name) {
      openList(reg, line, copy);
      return;
    }
    const c = reg.commands.get(cmd.name);
    if (c && live(reg, c.copy, copy)) await c.run(cmd.args, line);
  }
  __name(act, "act");
  function claims(segments, copy) {
    const reg = registry();
    const cmd = parse(segments);
    return Boolean(cmd?.name && live(reg, reg.commands.get(cmd.name)?.copy, copy));
  }
  __name(claims, "claims");
  function register(copy, cmd) {
    const reg = registry();
    if (!live(reg, copy, copy)) return false;
    const { name, description, run } = cmd ?? {};
    if (typeof name !== "string" || !NAME.test(name) || typeof run !== "function") return false;
    const held = reg.commands.get(name)?.copy;
    if (held && held.plugin !== copy.plugin && live(reg, held, copy)) return false;
    reg.commands.set(name, { name, description, run, copy });
    return true;
  }
  __name(register, "register");
  function leave(copy) {
    const reg = registry();
    for (const [name, c] of reg.commands) if (c.copy === copy) reg.commands.delete(name);
    if (reg.list?.copy === copy) closeList(reg);
  }
  __name(leave, "leave");
  function createLineCommands({ events, ui, data, plugin, workspace, write, isHidden }) {
    const HANDLER = { version: VERSION, handle, act, claims, register, leave };
    const me = { plugin, workspace, data, ui, write, isHidden, handler: HANDLER, gone: false, off };
    let id = events.on("lineitem.created", async (ev) => {
      try {
        await reg.handler?.handle(ev, me);
      } catch {
      }
    }, { collection: "*" });
    const g = (
      /** @type {any} */
      globalThis
    );
    const reg = g[Symbol.for("thymer.lineCommands")] ??= {};
    reg.commands ??= /* @__PURE__ */ new Map();
    reg.copies ??= /* @__PURE__ */ new Map();
    reg.claimed ??= /* @__PURE__ */ new Map();
    reg.handler ??= null;
    reg.list ??= null;
    function elect() {
      let best = null;
      for (const c of reg.copies.values())
        if (c.workspace === workspace && (!best || c.handler.version >= best.version)) best = c.handler;
      reg.handler = best;
    }
    __name(elect, "elect");
    function off() {
      me.gone = true;
      if (id !== null) try {
        events.off(id);
        id = null;
      } catch {
      }
      try {
        reg.handler?.leave(me);
      } catch {
      }
      if (reg.copies.get(plugin) === me) reg.copies.delete(plugin);
      elect();
    }
    __name(off, "off");
    const prev = reg.copies.get(plugin);
    if (prev) try {
      prev.off();
    } catch {
    }
    reg.copies.delete(plugin);
    reg.copies.set(plugin, me);
    elect();
    return {
      register(cmd) {
        try {
          return !me.gone && reg.handler?.register(me, cmd) === true;
        } catch {
          return false;
        }
      },
      claimsLine(segments) {
        try {
          return !me.gone && reg.handler?.claims(segments, me) === true;
        } catch {
          return false;
        }
      },
      off
    };
  }
  __name(createLineCommands, "createLineCommands");

  // src/panel.css
  var panel_default = ".dg-panel {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 12px;\n  align-items: flex-start;\n}\n\n/* Equal columns whatever the picture's width; they stack when the panel, not the window, is narrow. */\n.dg-col,\n.dg-preview-box {\n  flex: 1 1 200px;\n}\n\n.dg-col {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n\n.dg-editor {\n  width: 100%;\n  min-height: 220px;\n  box-sizing: border-box;\n  font-family: monospace;\n}\n\n.dg-buttons {\n  display: flex;\n  gap: 8px;\n  align-items: center;\n}\n\n.dg-preview-box img {\n  max-width: 100%;\n  height: auto;\n  display: block;\n  background: #fff;\n}\n\n.dg-error {\n  color: #b00020;\n  white-space: pre-wrap;\n}\n\n.dg-warn {\n  color: #8a6d00;\n  white-space: pre-wrap;\n}\n\n.dg-consent {\n  border: 1px solid currentColor;\n  padding: 8px;\n  display: flex;\n  gap: 8px;\n  align-items: center;\n}\n\n/* display:flex above would otherwise beat the hidden attribute. */\n.dg-consent[hidden] {\n  display: none;\n}\n";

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
    return text.replace(/\r\n/g, "\n").replace(/\t/g, "  ").replace(/^[^\S\n]+$/gm, "");
  }
  __name(normalize, "normalize");
  function segmentText(segments) {
    let text = "";
    for (const seg of segments ?? []) {
      if (TEXT_SEGMENTS.has(seg.type)) text += seg.text ?? "";
      else if (seg.type === "linkobj") text += seg.text?.link ?? "";
      else return { bad: seg.type || "unknown" };
    }
    return { text };
  }
  __name(segmentText, "segmentText");
  function firstLineText(block) {
    const line = block.children?.[0];
    if (!line || line.type !== "text") return "";
    return segmentText(line.segments).text?.trim().toLowerCase() ?? "";
  }
  __name(firstLineText, "firstLineText");
  function parse2(text) {
    const lines = normalize(text).split("\n");
    const type = lines[0].trim().toLowerCase();
    if (!TYPES.includes(type)) return null;
    const body = lines.slice(1).join("\n");
    if (!body.trim()) return null;
    return { type, body };
  }
  __name(parse2, "parse");
  function linesFromBlock(block) {
    const emitted = [];
    const walk = /* @__PURE__ */ __name((item, depth) => {
      if (item.type !== "text") {
        throw unsupported(item.type || "unknown", emitted.length + 1);
      }
      const { text: raw, bad } = segmentText(item.segments);
      if (bad) throw unsupported(bad, emitted.length + 1);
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
    return new Error(`Line ${line}: unsupported ${type}`);
  }
  __name(unsupported, "unsupported");
  async function hash(text) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalize(text)));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  __name(hash, "hash");
  function svgDataUri(svg) {
    const stripped = svg.replace(/^\s*<\?xml[^>]*\?>\s*/, "");
    const escaped = stripped.replace(/[%#&<>"\x00-\x1f\x7f]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
    return `data:image/svg+xml;charset=utf-8,${escaped}`;
  }
  __name(svgDataUri, "svgDataUri");
  var TITLE = "Diagrams as Code";
  var MAX_PICTURE_BYTES = 2097152;
  var WARN_PICTURE_BYTES = 524288;
  var pictureLimitMessage = /* @__PURE__ */ __name((bytes) => `Picture is over the ${MAX_PICTURE_BYTES / 2 ** 20} MiB limit${bytes === void 0 ? "" : ` (${bytes} bytes)`}`, "pictureLimitMessage");
  var pictureWarnMessage = /* @__PURE__ */ __name((bytes) => `Picture is over ${WARN_PICTURE_BYTES / 2 ** 10} KiB (${bytes} bytes) but was saved.`, "pictureWarnMessage");
  function sizedArtifact(svg) {
    const html = `<img src="${svgDataUri(svg)}" style="max-width:100%;height:auto;display:block;background:#fff;">`;
    const bytes = new TextEncoder().encode(html).length;
    return { html, bytes, warn: bytes > WARN_PICTURE_BYTES, overLimit: bytes > MAX_PICTURE_BYTES };
  }
  __name(sizedArtifact, "sizedArtifact");

  // src/kroki.js
  var LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]"]);
  function isLoopbackUrl(url) {
    return LOOPBACK_HOSTS.has(url.hostname);
  }
  __name(isLoopbackUrl, "isLoopbackUrl");
  function validateServer(server) {
    let url;
    try {
      url = new URL(String(server ?? "").replace(/\/+$/, ""));
    } catch {
      throw new Error("invalid Kroki server URL");
    }
    if (/[?#]/.test(url.href) || url.username || url.password) {
      throw new Error("Kroki server URL must not contain a query, fragment, or credentials");
    }
    const loopback = url.protocol === "http:" && isLoopbackUrl(url);
    if (url.protocol !== "https:" && !loopback) {
      throw new Error("Kroki server must use https, or http on localhost");
    }
    return url;
  }
  __name(validateServer, "validateServer");
  async function readText(res) {
    const reader = res.body?.getReader?.();
    if (!reader) return res.text();
    const decoder = new TextDecoder();
    let text = "";
    let bytes = 0;
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_PICTURE_BYTES) {
        reader.cancel().catch(() => {
        });
        const err = new Error(pictureLimitMessage());
        err.overLimit = true;
        throw err;
      }
      text += decoder.decode(value, { stream: true });
    }
  }
  __name(readText, "readText");
  async function render(server, type, body, signal) {
    const base = validateServer(server).href.replace(/\/+$/, "");
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 3e4);
    let res;
    let responseText;
    try {
      res = await fetch(`${base}/${type}/svg`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body,
        signal: AbortSignal.any([timeout.signal, signal].filter(Boolean))
      });
      responseText = await readText(res).catch((err) => {
        if (res.status === 200 || signal?.aborted) throw err;
        return "";
      });
    } catch (err) {
      if (signal?.aborted || err.overLimit) throw err;
      const wrapped = new Error("cannot reach server");
      wrapped.cause = err;
      throw wrapped;
    } finally {
      clearTimeout(timer);
    }
    if (res.status !== 200) {
      const detail = responseText.trim().split("\n").slice(0, 5).join("\n");
      const err = new Error(`Kroki server returned ${res.status}${detail ? `
${detail}` : ""}`);
      err.status = res.status;
      throw err;
    }
    const svg = responseText;
    const contentType = res.headers?.get?.("content-type") ?? "";
    if (!contentType.includes("svg") && !svg.trim().slice(0, 512).includes("<svg")) {
      throw new Error("server returned non-SVG response");
    }
    return svg;
  }
  __name(render, "render");

  // src/page.js
  async function diagrams(record, items) {
    items ??= await record.getLineItems(false);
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
  var codeOf = /* @__PURE__ */ __name((item) => item?.props?.["dg-code"], "codeOf");
  var hashOf = /* @__PURE__ */ __name((item) => item?.props?.["dg-hash"], "hashOf");
  var isCode = /* @__PURE__ */ __name((item) => item.type === "artifact" && typeof codeOf(item) === "string", "isCode");
  var diagramArtifacts = /* @__PURE__ */ __name((items) => items.filter(isCode), "diagramArtifacts");
  async function removeBlock(block) {
    const { descendants } = await block.getTreeContext();
    const kept = descendants.find((item) => item.type === "artifact");
    if (kept) throw new Error(`block holds an artifact (${kept.guid}); nothing deleted`);
    for (const item of [...descendants].reverse().concat(block)) {
      if (!await item.delete()) throw new Error("could not delete block content");
    }
  }
  __name(removeBlock, "removeBlock");
  var queues = /* @__PURE__ */ new Map();
  function enqueue(key, job) {
    const run = (queues.get(key) ?? Promise.resolve()).then(job);
    const tail = run.catch(() => {
    });
    queues.set(key, tail);
    tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return run;
  }
  __name(enqueue, "enqueue");
  async function setProps(item, props) {
    if (!await item.setMetaProperties(props)) throw new Error("could not set artifact properties");
  }
  __name(setProps, "setProps");
  async function createTagged(record, parent, after, content, props) {
    const created = await record.createArtifact(parent, after, content);
    if (!created) throw new Error("could not create the artifact");
    try {
      await setProps(created, props);
    } catch (err) {
      await created.delete().catch(() => {
      });
      throw err;
    }
    return created;
  }
  __name(createTagged, "createTagged");
  async function placeAfter(record, line) {
    const parent = line.parent_guid && line.parent_guid !== record.guid ? await line.getParent() : null;
    return [parent === record ? null : parent, line];
  }
  __name(placeAfter, "placeAfter");
  function commandLineSlot(record, items, guid) {
    const item = items.find((candidate) => candidate.guid === guid);
    if (!item) return null;
    if (items.some((candidate) => candidate.parent_guid === guid)) return { item, keep: true, anchor: { afterGuid: guid } };
    const isTop = /* @__PURE__ */ __name((candidate) => !candidate.parent_guid || candidate.parent_guid === record.guid, "isTop");
    const top = isTop(item);
    const siblings = items.filter((candidate) => top ? isTop(candidate) : candidate.parent_guid === item.parent_guid);
    const previous = siblings[siblings.findIndex((candidate) => candidate.guid === guid) - 1];
    return { item, keep: false, anchor: previous ? { afterGuid: previous.guid } : { parentGuid: top ? null : item.parent_guid } };
  }
  __name(commandLineSlot, "commandLineSlot");
  async function updatePicture(artifact, type, html, props, sourceHash) {
    await setProps(artifact, { ...props, "dg-hash": null });
    if (!await artifact.updateArtifact({ html, title: type })) throw new Error("could not update the artifact");
    await setProps(artifact, { "dg-hash": sourceHash });
  }
  __name(updatePicture, "updatePicture");
  function saveDiagram(record, artifact, type, html, code, hash2, { expect, anchor: { afterGuid, parentGuid } = {} } = {}) {
    const save = /* @__PURE__ */ __name(async () => {
      if (!artifact) {
        const items = afterGuid || parentGuid ? await record.getLineItems(false) : [];
        const line = afterGuid && items.find((item) => item.guid === afterGuid);
        const owner = parentGuid && items.find((item) => item.guid === parentGuid);
        const [parent, after] = line ? await placeAfter(record, line) : [owner || null, null];
        return createTagged(record, parent, after, { title: type, html }, { "dg-code": code, "dg-hash": hash2 });
      }
      if (typeof expect === "string") {
        const live2 = (await record.getLineItems(false)).find((item) => item.guid === artifact.guid);
        if (codeOf(live2) !== expect) {
          throw Object.assign(new Error("diagram changed while drawing"), { conflict: true });
        }
      }
      await updatePicture(artifact, type, html, { "dg-code": code }, hash2);
      return artifact;
    }, "save");
    return artifact ? enqueue(artifact.guid, save) : save();
  }
  __name(saveDiagram, "saveDiagram");
  function adopt(record, block, existing, type, html, code, sourceHash) {
    const liveBlock = /* @__PURE__ */ __name(async () => {
      const live2 = (await record.getLineItems(false)).find((item) => item.guid === block.guid);
      if (live2) await live2.getTreeContext();
      return live2;
    }, "liveBlock");
    const unchanged = /* @__PURE__ */ __name(async (live2) => {
      const { text } = linesFromBlock(live2);
      return text !== null && await hash(text) === sourceHash;
    }, "unchanged");
    const run = /* @__PURE__ */ __name(async () => {
      const live2 = await liveBlock();
      if (!live2) return existing;
      if (isCode(existing ?? {})) {
        const { text } = linesFromBlock(live2);
        if (text !== null && await hash(text) === await hash(codeOf(existing))) {
          await removeBlock(live2);
          await setProps(existing, { "dg-src": null }).catch(() => {
          });
        } else {
          await setProps(existing, { "dg-src": null });
        }
        return existing;
      }
      if (!await unchanged(live2)) throw new Error("block changed while drawing");
      const tags = { "dg-code": code, "dg-hash": sourceHash, "dg-src": block.guid };
      let artifact = existing;
      if (existing && html) {
        await updatePicture(existing, type, html, tags, sourceHash);
      } else if (existing) {
        await setProps(existing, tags);
      } else {
        const [parent, after] = await placeAfter(record, block);
        artifact = await createTagged(record, parent, after, { title: type, html }, tags);
      }
      const again = await liveBlock();
      if (again && !await unchanged(again)) throw new Error("block changed while drawing");
      if (again) await removeBlock(again);
      await setProps(artifact, { "dg-src": null }).catch(() => {
      });
      return artifact;
    }, "run");
    return enqueue(existing?.guid ?? block.guid, run);
  }
  __name(adopt, "adopt");

  // src/draw.js
  var CONCURRENCY = 3;
  var isTransient = /* @__PURE__ */ __name((err) => [502, 503, 504].includes(err.status) || err.cause instanceof TypeError, "isTransient");
  async function drawPage(record, server, ui, consentFn, retryMs = 1e3) {
    let base;
    try {
      base = validateServer(server);
    } catch (err) {
      ui.addToaster({ title: TITLE, message: err.message, dismissible: true });
      return;
    }
    const items = await record.getLineItems(false);
    const blocks = await diagrams(record, items);
    const direct = [];
    const renders = [];
    const claimed = /* @__PURE__ */ new Set();
    let unchanged = 0;
    let failed = 0;
    let warnings = 0;
    let firstError = null;
    const fail = /* @__PURE__ */ __name((err) => {
      failed += 1;
      firstError ??= err.message;
    }, "fail");
    for (const block of blocks) {
      try {
        const pic = picture(items, block);
        if (typeof codeOf(pic) === "string") {
          claimed.add(pic.guid);
          direct.push({ block, pic });
          continue;
        }
        const { text, error } = linesFromBlock(block);
        if (error) throw new Error(error);
        const parsed = parse2(text);
        if (!parsed) {
          unchanged += 1;
          continue;
        }
        const sourceHash = await hash(text);
        const job = { block, pic, type: parsed.type, body: parsed.body, code: text, hash: sourceHash };
        if (hashOf(pic) === sourceHash) direct.push(job);
        else renders.push(job);
      } catch (err) {
        fail(err);
      }
    }
    for (const artifact of diagramArtifacts(items)) {
      if (claimed.has(artifact.guid)) continue;
      try {
        const code = codeOf(artifact);
        const sourceHash = await hash(code);
        if (hashOf(artifact) === sourceHash) {
          unchanged += 1;
          continue;
        }
        const parsed = parse2(code);
        if (!parsed) throw new Error("A diagram has no type line or no body");
        renders.push({ artifact, type: parsed.type, body: parsed.body, code, hash: sourceHash });
      } catch (err) {
        fail(err);
      }
    }
    if (renders.length > 0 && !isLoopbackUrl(base)) {
      const consented = await consentFn(base.origin);
      if (!consented) {
        ui.addToaster({ title: TITLE, message: "Cancelled: consent declined.", dismissible: true });
        return;
      }
    }
    let converted = 0;
    for (const { block, pic, type, code, hash: sourceHash } of direct) {
      try {
        await adopt(record, block, pic, type, null, code, sourceHash);
        converted += 1;
      } catch (err) {
        fail(err);
      }
    }
    let drawn = 0;
    let halted = false;
    let next = 0;
    const renderOnce = /* @__PURE__ */ __name(async (job) => {
      try {
        return await render(server, job.type, job.body);
      } catch (err) {
        if (!isTransient(err) || halted) throw err;
        if (retryMs > 0) await new Promise((resolve) => setTimeout(resolve, retryMs));
        if (halted) throw err;
        return render(server, job.type, job.body);
      }
    }, "renderOnce");
    const runJob = /* @__PURE__ */ __name(async (job) => {
      try {
        const svg = await renderOnce(job);
        const size = sizedArtifact(svg);
        if (size.overLimit) throw new Error(pictureLimitMessage(size.bytes));
        if (job.block) {
          await adopt(record, job.block, job.pic, job.type, size.html, job.code, job.hash);
          converted += 1;
        } else {
          await saveDiagram(record, job.artifact, job.type, size.html, job.code, job.hash, { expect: job.code });
          drawn += 1;
        }
        if (size.warn) warnings += 1;
      } catch (err) {
        if (err.conflict) {
          unchanged += 1;
          return;
        }
        fail(err);
        if (err.status === 429) halted = true;
      }
    }, "runJob");
    const worker = /* @__PURE__ */ __name(async () => {
      while (!halted) {
        const i = next;
        if (i >= renders.length) return;
        next += 1;
        await runJob(renders[i]);
      }
    }, "worker");
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    failed += Math.max(0, renders.length - next);
    let message = `Drawn: ${drawn}, converted: ${converted}, unchanged: ${unchanged}, failed: ${failed}`;
    if (warnings > 0) message += `; ${warnings} warnings`;
    if (failed > 0) message += `
First error: ${firstError}`;
    ui.addToaster({ title: TITLE, message, dismissible: true });
  }
  __name(drawPage, "drawPage");

  // src/consent.js
  var consentKey = /* @__PURE__ */ __name((origin) => `dg-consent:${origin}`, "consentKey");
  function hasConsent(origin, memory) {
    if (memory.has(origin)) return true;
    try {
      return globalThis.localStorage.getItem(consentKey(origin)) === "1";
    } catch {
      return false;
    }
  }
  __name(hasConsent, "hasConsent");
  function rememberConsent(origin, memory) {
    memory.add(origin);
    try {
      globalThis.localStorage.setItem(consentKey(origin), "1");
    } catch {
    }
  }
  __name(rememberConsent, "rememberConsent");

  // src/panel.js
  var AUTO_PREVIEW_MS = 800;
  var STARTER = "mermaid\ngraph LR\n  A --> B";
  function mountPanel(panel, state) {
    const root = panel.getElement();
    panel.setTitle(TITLE);
    const el = /* @__PURE__ */ __name((tag, cls) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      return node;
    }, "el");
    const statusEl = el("div", "dg-status");
    const consentBanner = el("div", "dg-consent");
    consentBanner.hidden = true;
    const allowBtn = el("button");
    allowBtn.textContent = "Allow";
    const declineBtn = el("button");
    declineBtn.textContent = "Decline";
    const messageEl = el("span");
    consentBanner.appendChild(messageEl);
    consentBanner.appendChild(allowBtn);
    consentBanner.appendChild(declineBtn);
    const promptBar = el("div", "dg-prompt");
    promptBar.hidden = true;
    const errorEl = el("div", "dg-error");
    errorEl.hidden = true;
    const select = el("select", "dg-select");
    const textarea = el("textarea", "dg-editor");
    const newBtn = el("button");
    newBtn.textContent = "New diagram";
    const previewBtn = el("button");
    previewBtn.textContent = "Preview";
    const saveBtn = el("button");
    saveBtn.textContent = "Save";
    const switchBtn = el("button");
    switchBtn.textContent = "Switch to current page";
    const autoBox = el("input");
    autoBox.type = "checkbox";
    autoBox.checked = true;
    const autoLabel = el("label");
    autoLabel.textContent = "Auto-preview";
    autoLabel.prepend(autoBox);
    const leftCol = el("div", "dg-col");
    leftCol.appendChild(select);
    leftCol.appendChild(textarea);
    const buttons = el("div", "dg-buttons");
    for (const control of [newBtn, previewBtn, saveBtn]) buttons.appendChild(control);
    leftCol.appendChild(buttons);
    const secondRow = el("div", "dg-buttons");
    secondRow.appendChild(switchBtn);
    secondRow.appendChild(autoLabel);
    leftCol.appendChild(secondRow);
    const previewBox = el("div", "dg-preview-box");
    const panelDiv = el("div", "dg-panel");
    panelDiv.appendChild(leftCol);
    panelDiv.appendChild(previewBox);
    root.replaceChildren(statusEl, consentBanner, promptBar, errorEl, panelDiv);
    let record = state.activeRecord;
    const krokiUrl = state.krokiUrl;
    let newDiagram = state.newDiagram ?? null;
    state.newDiagram = null;
    let artifacts = [];
    let currentIndex = -1;
    let currentArtifact = null;
    let loadedText = "";
    let openText = null;
    let cache = null;
    let inflight = null;
    let debounceTimer = null;
    let saving = false;
    let view = 0;
    let loading = false;
    let loadFailed = false;
    const dirty = /* @__PURE__ */ __name(() => record !== null && textarea.value !== loadedText, "dirty");
    function setEditor(text, stored) {
      textarea.value = text;
      loadedText = text;
      openText = stored;
    }
    __name(setEditor, "setEditor");
    let serverError = "";
    let previewError = false;
    const showError = /* @__PURE__ */ __name((message, warn = false) => {
      previewError = false;
      errorEl.textContent = message;
      errorEl.className = warn ? "dg-warn" : "dg-error";
      errorEl.hidden = false;
    }, "showError");
    const clearError = /* @__PURE__ */ __name(() => {
      if (serverError) showError(serverError);
      else errorEl.hidden = true;
    }, "clearError");
    const showPrompt = /* @__PURE__ */ __name((message, primary, secondary, onPrimary, onSecondary) => {
      promptBar.replaceChildren();
      const text = el("span");
      text.textContent = message;
      const primaryBtn = el("button");
      primaryBtn.textContent = primary;
      primaryBtn.addEventListener("click", () => {
        promptBar.hidden = true;
        onPrimary();
      });
      const secondaryBtn = el("button");
      secondaryBtn.textContent = secondary;
      secondaryBtn.addEventListener("click", () => {
        promptBar.hidden = true;
        onSecondary();
      });
      promptBar.appendChild(text);
      promptBar.appendChild(primaryBtn);
      promptBar.appendChild(secondaryBtn);
      promptBar.hidden = false;
    }, "showPrompt");
    let serverUrl = null;
    try {
      serverUrl = validateServer(krokiUrl);
      statusEl.textContent = serverUrl.origin;
    } catch (err) {
      serverError = err.message;
      showError(serverError);
    }
    const loopback = serverUrl !== null && isLoopbackUrl(serverUrl);
    const origin = serverUrl?.origin ?? "";
    const granted = /* @__PURE__ */ __name(() => {
      if (loopback) return true;
      if (!hasConsent(origin, state.consentMemory)) return false;
      consentBanner.hidden = true;
      return true;
    }, "granted");
    const askAgain = /* @__PURE__ */ __name(() => {
      if (serverUrl) consentBanner.hidden = false;
    }, "askAgain");
    const setEditingEnabled = /* @__PURE__ */ __name((on) => {
      textarea.disabled = !on;
      newBtn.disabled = !on;
      previewBtn.disabled = !on;
      saveBtn.disabled = !on;
    }, "setEditingEnabled");
    const otherPanelRecord = /* @__PURE__ */ __name(() => state.ui.getPanels?.().find((p) => p !== panel && p.getActiveRecord() !== null)?.getActiveRecord() ?? null, "otherPanelRecord");
    const updateSwitchState = /* @__PURE__ */ __name(() => {
      switchBtn.disabled = saving || loading || dirty() || !(otherPanelRecord() || loadFailed);
    }, "updateSwitchState");
    const setSaving = /* @__PURE__ */ __name((on) => {
      saving = on;
      saveBtn.disabled = on;
      newBtn.disabled = on;
      select.disabled = on || artifacts.length === 0;
      updateSwitchState();
    }, "setSaving");
    const abortInflight = /* @__PURE__ */ __name(() => {
      inflight?.abort();
      inflight = null;
    }, "abortInflight");
    const clearPreview = /* @__PURE__ */ __name(() => previewBox.replaceChildren(), "clearPreview");
    const showSvg = /* @__PURE__ */ __name((svg) => {
      const img = el("img", "dg-preview");
      img.src = svgDataUri(svg);
      previewBox.replaceChildren(img);
    }, "showSvg");
    async function doRender() {
      const parsed = parse2(textarea.value);
      if (!parsed) {
        clearPreview();
        return;
      }
      abortInflight();
      const controller = new AbortController();
      inflight = controller;
      try {
        const sourceHash = await hash(textarea.value);
        if (inflight !== controller || !root.isConnected) return;
        if (cache?.hash === sourceHash) {
          showSvg(cache.svg);
          if (previewError) clearError();
          return;
        }
        if (!granted()) return;
        const svg = await render(krokiUrl, parsed.type, parsed.body, controller.signal);
        if (inflight !== controller) return;
        if (await hash(textarea.value) !== sourceHash || inflight !== controller) return;
        cache = { hash: sourceHash, svg };
        showSvg(svg);
        if (previewError) clearError();
      } catch (err) {
        if (inflight === controller && err.name !== "AbortError") {
          showError(err.message);
          previewError = true;
        }
      } finally {
        if (inflight === controller) inflight = null;
      }
    }
    __name(doRender, "doRender");
    const findLive = /* @__PURE__ */ __name(async (guid) => diagramArtifacts(await record.getLineItems(false)).find((item) => item.guid === guid), "findLive");
    const typeOf = /* @__PURE__ */ __name((code) => code.split("\n", 1)[0].trim().toLowerCase(), "typeOf");
    async function loadIndex(index) {
      const mine = ++view;
      abortInflight();
      clearTimeout(debounceTimer);
      cache = null;
      promptBar.hidden = true;
      clearPreview();
      currentIndex = index;
      select.value = String(index);
      if (index >= 0) currentArtifact = artifacts[index] ?? null;
      setEditingEnabled(false);
      let live2;
      let failure = "";
      try {
        live2 = currentArtifact && await findLive(currentArtifact.guid);
      } catch (err) {
        failure = err.message;
      }
      if (view !== mine) return;
      if (!live2) {
        setEditor("", null);
        showError(failure || "The diagram was deleted on the page.");
        setEditingEnabled(false);
        newBtn.disabled = false;
        updateSwitchState();
        return;
      }
      currentArtifact = live2;
      const text = codeOf(live2);
      clearError();
      setEditor(text, text);
      setEditingEnabled(true);
      updateSwitchState();
      if (autoBox.checked && granted()) await doRender();
    }
    __name(loadIndex, "loadIndex");
    function enterAuthoring(text = STARTER) {
      view += 1;
      abortInflight();
      clearTimeout(debounceTimer);
      cache = null;
      promptBar.hidden = true;
      clearPreview();
      currentArtifact = null;
      currentIndex = -1;
      select.value = "";
      setEditor(text, null);
      clearError();
      setEditingEnabled(true);
      updateSwitchState();
    }
    __name(enterAuthoring, "enterAuthoring");
    async function listDiagrams() {
      const items = await record.getLineItems(false);
      artifacts = diagramArtifacts(items);
      const typed = (await diagrams(record, items)).length;
      select.replaceChildren();
      artifacts.forEach((item, i) => {
        const option = el("option");
        option.value = String(i);
        option.textContent = `#${i + 1} ${typeOf(codeOf(item))}`;
        select.appendChild(option);
      });
      const hint = typed > 0 ? `Run Draw to convert ${typed} code block(s).` : "";
      statusEl.textContent = [serverUrl?.origin, hint].filter(Boolean).join(" - ");
    }
    __name(listDiagrams, "listDiagrams");
    async function loadDiagrams() {
      view += 1;
      loading = true;
      setEditingEnabled(false);
      select.disabled = true;
      switchBtn.disabled = true;
      promptBar.hidden = true;
      try {
        await listDiagrams();
      } catch (err) {
        loading = false;
        loadFailed = true;
        artifacts = [];
        currentArtifact = null;
        select.replaceChildren();
        setEditor("", null);
        clearPreview();
        showError(err.message);
        updateSwitchState();
        return;
      }
      loading = false;
      loadFailed = false;
      const usable = artifacts.length > 0;
      select.disabled = !usable;
      if (newDiagram) {
        anchor = newDiagram.anchor ?? {};
        enterAuthoring(newDiagram.text);
        newDiagram = null;
      } else if (usable) {
        await loadIndex(0);
      } else {
        enterAuthoring();
      }
      updateSwitchState();
    }
    __name(loadDiagrams, "loadDiagrams");
    async function doSave(overwrite = false) {
      if (saving) return;
      promptBar.hidden = true;
      const text = textarea.value;
      const parsed = parse2(text);
      if (!parsed) {
        showError("Add a Kroki type and diagram text before saving.");
        return;
      }
      setSaving(true);
      try {
        await writeAndDraw(text, parsed, overwrite);
      } catch (err) {
        showError(err.message);
      } finally {
        setSaving(false);
      }
    }
    __name(doSave, "doSave");
    async function writeAndDraw(text, parsed, overwrite) {
      clearError();
      if (!granted()) {
        askAgain();
        return;
      }
      let live2 = null;
      if (currentArtifact) {
        live2 = await findLive(currentArtifact.guid);
        if (!live2) {
          showPrompt(
            "The diagram was deleted on the page.",
            "Create new",
            "Cancel",
            () => {
              currentArtifact = null;
              currentIndex = -1;
              select.value = "";
              doSave();
            },
            () => {
            }
          );
          return;
        }
      }
      const sourceHash = await hash(text);
      let svg;
      if (cache?.hash === sourceHash) {
        svg = cache.svg;
      } else {
        try {
          svg = await render(krokiUrl, parsed.type, parsed.body);
        } catch (err) {
          showError(err.message);
          return;
        }
      }
      const size = sizedArtifact(svg);
      if (size.overLimit) {
        showError(`${pictureLimitMessage(size.bytes)}; the picture was not saved.`);
        return;
      }
      let saved;
      try {
        saved = await saveDiagram(record, live2, parsed.type, size.html, text, sourceHash, { anchor, ...overwrite ? {} : { expect: openText } });
      } catch (err) {
        if (err.conflict) {
          showPrompt(
            "The diagram changed outside the panel.",
            "Reload",
            "Overwrite",
            () => loadIndex(currentIndex),
            () => doSave(true)
          );
          return;
        }
        showError(err.message);
        const stored = live2 && await findLive(live2.guid).catch(() => null);
        if (codeOf(stored) === text) openText = text;
        return;
      }
      loadedText = text;
      openText = text;
      if (live2) {
        currentArtifact = live2;
        const option = select.children[currentIndex];
        if (option) option.textContent = `#${currentIndex + 1} ${typeOf(text)}`;
      } else {
        currentArtifact = saved;
        await listDiagrams();
        currentIndex = artifacts.findIndex((item) => item.guid === saved.guid);
        currentArtifact = artifacts[currentIndex] ?? saved;
        select.value = String(currentIndex);
      }
      if (size.warn) showError(pictureWarnMessage(size.bytes), true);
      else clearError();
    }
    __name(writeAndDraw, "writeAndDraw");
    const guardUnsaved = /* @__PURE__ */ __name((action) => {
      if (!dirty()) {
        action();
        return;
      }
      showPrompt("You have unsaved edits.", "Discard", "Stay", action, () => {
      });
    }, "guardUnsaved");
    allowBtn.addEventListener("click", () => {
      rememberConsent(origin, state.consentMemory);
      consentBanner.hidden = true;
      if (autoBox.checked && textarea.value) doRender();
    });
    declineBtn.addEventListener("click", () => {
      consentBanner.hidden = true;
    });
    newBtn.addEventListener("click", () => guardUnsaved(enterAuthoring));
    previewBtn.addEventListener("click", () => {
      if (!granted()) askAgain();
      doRender();
    });
    saveBtn.addEventListener("click", () => doSave());
    switchBtn.addEventListener("click", () => {
      const target = otherPanelRecord() ?? (loadFailed ? record : null);
      if (!target || dirty()) return;
      if (target.guid !== record.guid) newDiagram = null;
      record = target;
      loadDiagrams();
    });
    autoBox.addEventListener("change", () => {
      if (autoBox.checked && granted()) doRender();
    });
    textarea.addEventListener("input", () => {
      abortInflight();
      clearTimeout(debounceTimer);
      updateSwitchState();
      debounceTimer = setTimeout(() => {
        if (autoBox.checked && granted()) doRender();
      }, AUTO_PREVIEW_MS);
    });
    select.addEventListener("change", () => {
      const index = Number(select.value);
      guardUnsaved(() => loadIndex(index));
      if (dirty()) select.value = String(currentIndex);
    });
    let anchor = {};
    const remember = /* @__PURE__ */ __name((line) => {
      if (line && !root.contains(line)) anchor = { afterGuid: line.getAttribute("data-guid") };
    }, "remember");
    const onPointer = /* @__PURE__ */ __name((event) => remember(event.composedPath().find((n) => n.nodeType === 1 && n.matches(".listitem[data-guid]"))), "onPointer");
    const onKey = /* @__PURE__ */ __name(() => remember(document.querySelector(".listitem-with-caret[data-guid]")), "onKey");
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keyup", onKey, true);
    onKey();
    const handlerIds = [];
    const onPanelEvent = /* @__PURE__ */ __name((event) => {
      if (event.panel === panel || !root.isConnected) {
        document.removeEventListener("pointerdown", onPointer, true);
        document.removeEventListener("keyup", onKey, true);
        abortInflight();
        clearTimeout(debounceTimer);
        for (const id of handlerIds.splice(0)) state.events.off(id);
      } else if (record) {
        updateSwitchState();
      }
    }, "onPanelEvent");
    handlerIds.push(state.events.on("panel.closed", onPanelEvent));
    handlerIds.push(state.events.on("panel.navigated", onPanelEvent));
    if (!record) {
      statusEl.textContent = "Open a page to edit diagrams.";
      select.disabled = true;
      newBtn.disabled = true;
      switchBtn.disabled = true;
      autoBox.disabled = true;
      setEditingEnabled(false);
      return;
    }
    if (serverUrl && !loopback) {
      messageEl.textContent = `Send diagram text to ${origin}?`;
      consentBanner.hidden = hasConsent(origin, state.consentMemory);
    }
    loadDiagrams();
  }
  __name(mountPanel, "mountPanel");

  // src/plugin.js
  var DEFAULT_KROKI_URL = "https://kroki.io";
  var sameSegments = /* @__PURE__ */ __name((a, b) => JSON.stringify(a) === JSON.stringify(b), "sameSegments");
  var Plugin = class extends AppPlugin {
    static {
      __name(this, "Plugin");
    }
    unloaded = false;
    // set by onUnload; a held run or write of the package checks it
    onLoad() {
      const state = {
        activeRecord: null,
        ui: this.ui,
        events: this.events,
        consentMemory: /* @__PURE__ */ new Set()
      };
      const refreshConfig = /* @__PURE__ */ __name(() => {
        state.krokiUrl = this.getConfiguration().custom?.krokiUrl || DEFAULT_KROKI_URL;
      }, "refreshConfig");
      refreshConfig();
      const consentFn = /* @__PURE__ */ __name(async (origin) => {
        if (hasConsent(origin, state.consentMemory)) return true;
        if (!globalThis.window?.confirm(`Send diagram text to ${origin}?`)) return false;
        rememberConsent(origin, state.consentMemory);
        return true;
      }, "consentFn");
      const activeRecord = /* @__PURE__ */ __name(() => {
        const record = this.ui.getActivePanel()?.getActiveRecord();
        if (!record) {
          this.ui.addToaster({
            title: TITLE,
            message: "Open a page first.",
            dismissible: true
          });
        }
        return record;
      }, "activeRecord");
      this.ui.injectCSS(panel_default);
      this.ui.addCommandPaletteCommand({
        label: "Draw diagrams on this page",
        icon: "ti-sitemap",
        onSelected: /* @__PURE__ */ __name(async () => {
          refreshConfig();
          const record = activeRecord();
          if (!record) return;
          await drawPage(record, state.krokiUrl, this.ui, consentFn);
        }, "onSelected")
      });
      const openEditor = /* @__PURE__ */ __name(async (record, newDiagram = null) => {
        refreshConfig();
        state.activeRecord = record;
        state.newDiagram = newDiagram;
        try {
          const panel = await this.ui.createPanel() ?? this.ui.getActivePanel();
          if (!panel) state.newDiagram = null;
          else panel.navigateToCustomType("diagram-editor");
        } catch (error) {
          state.newDiagram = null;
          throw error;
        }
      }, "openEditor");
      this.ui.addCommandPaletteCommand({
        label: "Edit diagrams on this page",
        icon: "ti-edit",
        onSelected: /* @__PURE__ */ __name(async () => {
          const record = activeRecord();
          if (!record) return;
          await openEditor(record);
        }, "onSelected")
      });
      this.ui.registerCustomPanelType("diagram-editor", (panel) => mountPanel(panel, state));
      const toast = /* @__PURE__ */ __name((message) => this.ui.addToaster({ title: TITLE, message, dismissible: true }), "toast");
      const write = /* @__PURE__ */ __name(async (lineGuid, text, expected) => {
        if (this.unloaded) return false;
        try {
          const live2 = await this.data.getLineItem(lineGuid);
          if (!live2 || live2.type !== "text") return false;
          if (expected && !sameSegments(live2.segments, expected)) return false;
          return Boolean(await live2.setSegments(text ? [{ type: "text", text }] : []));
        } catch {
          return false;
        }
      }, "write");
      const removeCommandLine = /* @__PURE__ */ __name(async (line) => {
        const stop = /* @__PURE__ */ __name(() => {
          toast("The line changed; run the command again.");
          return null;
        }, "stop");
        try {
          const seen = JSON.parse(JSON.stringify(line.segments));
          const slot = commandLineSlot(line.record, await line.record.getLineItems(false), line.guid);
          if (!slot) return stop();
          if (slot.keep) return await write(line.guid, "", seen) ? slot.anchor : stop();
          const live2 = await this.data.getLineItem(line.guid);
          if (this.unloaded || !live2 || !sameSegments(live2.segments, seen)) return stop();
          return await live2.delete() ? slot.anchor : stop();
        } catch {
          return stop();
        }
      }, "removeCommandLine");
      const lineCommands = createLineCommands({
        events: this.events,
        ui: this.ui,
        data: this.data,
        plugin: this.getGuid(),
        workspace: this.getWorkspaceGuid(),
        write
      });
      this.lineCommands = lineCommands;
      const register2 = /* @__PURE__ */ __name((name, description, run) => {
        if (!lineCommands.register({ name, description, run })) toast(`!${name} could not be registered.`);
      }, "register");
      register2("diagram", "edit a new diagram (!diagram [type])", async (args, line) => {
        if (this.unloaded) return;
        const type = args.trim().toLowerCase();
        if (type && !TYPES.includes(type)) {
          toast(`Unknown diagram type "${type}". Use !diagram or !diagram <type>, for example !diagram mermaid.`);
          return;
        }
        const anchor = await removeCommandLine(line);
        if (!anchor || this.unloaded) return;
        try {
          await openEditor(line.record, { text: type ? `${type}
` : STARTER, anchor });
        } catch (err) {
          toast(`Could not open the diagram editor: ${err.message}`);
        }
      });
      register2("diagram-draw", "draw the diagrams of this page", async (_args, line) => {
        if (this.unloaded) return;
        if (!await removeCommandLine(line) || this.unloaded) return;
        refreshConfig();
        try {
          await drawPage(line.record, state.krokiUrl, this.ui, consentFn);
        } catch (err) {
          toast(`Draw failed: ${err.message}`);
        }
      });
    }
    onUnload() {
      this.unloaded = true;
      this.lineCommands?.off();
    }
  };
  return __toCommonJS(plugin_exports);
})();
