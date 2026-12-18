/**
 * The review layer, in two halves that talk only by message:
 *
 * - The panel (Review button, composer, comments, copying feedback) owns every API
 *   call. Live, it runs in a shell page on the server's origin.
 * - The bridge runs inside the artifact document: selections, pins,
 *   highlights, decisions, colors, screenshots. Live, the artifact is an iframe
 *   on a different origin, so its own scripts cannot reach the API. Anything
 *   the bridge says is a proposal: comment text and clipboard access stay in the panel.
 *
 * Same convention as `sseSnippet` in templates.js: functions
 * that build `<script>` strings by concatenation, embedded values passed
 * through JSON.stringify with `<` escaped. Vanilla JS, zero deps, tolerant of
 * arbitrary agent-authored DOM.
 */
import { EVENT_HUB_JS } from './events.js';
const PANEL_CSS = `
:root { --aa-bg: Canvas; --aa-fg: CanvasText; --aa-accent: #d67858; }
html.aa-shell { color-scheme: light dark; height: 100%; background: var(--aa-bg); }
html.aa-shell body { margin: 0; height: 100%; overflow: hidden; background: var(--aa-bg); }
#artifact-frame { position: fixed; top: 0; left: 0; width: 100%; height: 100%; border: 0; display: block; }
body.aa-frame-narrow #artifact-frame { width: calc(100% - 400px); }
@media (max-width: 900px) { body.aa-frame-narrow #artifact-frame { width: 100%; } }
[data-artifact-annotate] {
  all: initial; user-select: none;
  /* Derived defaults; boot JS sets --aa-bg/--aa-fg/--aa-accent on <html> and
     --aa-host-* for host tokens that exist (an element rule beats an inherited
     custom property, so the host value must come through var(), not override). */
  --aa-muted: var(--aa-host-muted, color-mix(in srgb, var(--aa-fg) 55%, var(--aa-bg)));
  --aa-border: var(--aa-host-border, color-mix(in srgb, var(--aa-fg) 18%, var(--aa-bg)));
  --aa-code-bg: var(--aa-host-code-bg, color-mix(in srgb, var(--aa-fg) 6%, var(--aa-bg)));
}
[data-artifact-annotate] *, [data-artifact-annotate] *::before, [data-artifact-annotate] *::after { box-sizing: border-box; }
[data-artifact-annotate] [hidden] { display: none !important; }
[data-artifact-annotate] textarea, [data-artifact-annotate] .comment, [data-artifact-annotate] .reply, [data-artifact-annotate] .feedback { user-select: text; }
[data-artifact-annotate] button, [data-artifact-annotate] textarea { font: inherit; }
[data-artifact-annotate] :is(button, a, summary):focus-visible { outline: 2px solid var(--aa-accent); outline-offset: 3px; }
[data-artifact-annotate] button:disabled { opacity: .45; cursor: default; }
[data-artifact-annotate] .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@keyframes aa-pop {
  from { opacity: 0; transform: scale(.96) translateY(-4px); }
  to { opacity: 1; transform: none; }
}
@keyframes aa-toast {
  from { opacity: 0; transform: translateX(-50%) translateY(8px); }
  to { opacity: 1; transform: translateX(-50%); }
}
#artifact-ui {
  position: fixed; bottom: 20px; right: 20px; z-index: 2147483000;
  display: flex; gap: 8px; align-items: center;
}
#artifact-ui.review-open { right: 416px; }
#artifact-ui.review-open #artifact-annotate-btn { display: none; }
body.aa-review-layout { padding-right: 400px; }
#artifact-annotate-btn {
  font: 600 13px/1 system-ui, sans-serif;
  background: var(--aa-accent); color: var(--aa-bg);
  border: none; border-radius: 999px; padding: 10px 16px; cursor: pointer;
  box-shadow: 0 2px 8px rgba(0,0,0,.25);
  transition: transform .15s ease, box-shadow .15s ease;
}
@media print {
  #artifact-ui, #artifact-annotate-panel, #artifact-annotate-popover,
  #artifact-annotate-toast { display: none !important; }
  body { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  body.aa-review-layout { padding-right: 0 !important; }
}
#artifact-annotate-btn:hover { transform: translateY(-2px); box-shadow: 0 5px 14px rgba(0,0,0,.3); }
#artifact-annotate-btn.active {
  outline: 2px solid var(--aa-fg);
  box-shadow: 0 0 0 5px color-mix(in srgb, var(--aa-accent) 25%, transparent);
}
#artifact-annotate-btn .badge {
  display: inline-block; margin-left: 6px; min-width: 16px; padding: 0 4px;
  border-radius: 999px; background: var(--aa-bg); color: var(--aa-accent);
  font-size: 11px; text-align: center;
}
#artifact-annotate-panel {
  position: fixed; top: 16px; right: 16px; bottom: 16px; width: 380px; z-index: 2147483000;
  background: var(--aa-bg); color: var(--aa-fg);
  border: 1px solid var(--aa-border); border-radius: 16px; overflow: hidden;
  box-shadow: 0 12px 48px rgba(0,0,0,.18);
  font: 14px/1.55 system-ui, sans-serif; display: flex; flex-direction: column;
  visibility: hidden; transform: translateX(12px); opacity: 0;
  transition: transform .16s ease, opacity .16s ease, visibility .16s;
}
#artifact-annotate-panel.open { visibility: visible; transform: none; opacity: 1; }
#artifact-annotate-panel header {
  display: flex; align-items: center; gap: 16px; flex: none;
  padding: 16px 20px; border-bottom: 1px solid var(--aa-border);
}
#artifact-annotate-panel header h2 { font: 650 18px/1.4 system-ui, sans-serif; margin: 0 auto 0 0; padding: 0; border: 0; color: inherit; }
#artifact-annotate-panel .close { border: 0; background: none; color: var(--aa-muted); font-size: 24px; padding: 0 4px; cursor: pointer; }
#artifact-annotate-panel .compare { font-size: 12px; color: var(--aa-muted); text-decoration: none; }
#artifact-annotate-panel .compare:hover { color: var(--aa-fg); text-decoration: underline; }
#artifact-annotate-panel .panel-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
#artifact-annotate-panel .list { padding: 0 20px 20px; }
#artifact-annotate-panel .hint { color: var(--aa-muted); font-size: 13px; line-height: 1.5; margin: 0 0 16px; }
#artifact-annotate-panel .list-heading { margin: 4px 0 12px; font: 600 12px/1.5 system-ui, sans-serif; color: var(--aa-muted); }
#artifact-annotate-panel .list-heading span { margin-left: 6px; }
#artifact-annotate-panel .item {
  border: 1px solid var(--aa-border); border-radius: 10px; padding: 14px; margin-bottom: 10px; overflow-wrap: anywhere;
}
#artifact-annotate-panel .item-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 8px; font-size: 11px; }
#artifact-annotate-panel .intent-label { font-weight: 600; color: var(--aa-fg); }
#artifact-annotate-panel .item .quote {
  color: var(--aa-muted); font-size: 12px; margin-bottom: 10px; text-align: left; line-height: 1.5;
  overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
}
#artifact-annotate-panel .item .stale { color: var(--aa-accent); }
#artifact-annotate-panel .item .actions { display: flex; gap: 14px; margin-top: 12px; }
#artifact-annotate-panel .reply { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--aa-border); white-space: pre-wrap; }
#artifact-annotate-panel .empty { padding: 16px 8px 24px; text-align: center; color: var(--aa-muted); font-size: 13px; }
#artifact-annotate-panel .empty strong { font-weight: 500; color: var(--aa-fg); }
#artifact-annotate-panel .empty p { margin: 8px 0 0; }
#artifact-annotate-panel .item textarea {
  width: 100%; box-sizing: border-box; min-height: 50px; resize: vertical;
  font: 13px/1.5 system-ui, sans-serif; margin-top: 4px; padding: 6px 8px;
  background: var(--aa-code-bg); color: var(--aa-fg);
  border: 1px solid var(--aa-border); border-radius: 8px; outline: none;
}
#artifact-annotate-panel .item textarea:focus { border-color: var(--aa-accent); }
#artifact-annotate-panel button.link {
  background: none; border: none; color: var(--aa-muted); cursor: pointer;
  font-size: 12px; padding: 2px 0;
}
#artifact-annotate-panel button.link:hover { color: var(--aa-fg); text-decoration: underline; }
#artifact-annotate-panel footer { flex: none; padding: 16px 20px 20px; border-top: 1px solid var(--aa-border); }
#artifact-annotate-panel .copy-status { font-size: 12px; color: var(--aa-muted); margin: 0 0 12px; }
#artifact-annotate-panel .pin.active { color: var(--aa-accent); }
#artifact-annotate-panel .reload-artifact { width: 100%; margin-bottom: 12px; padding: 8px; border: 1px solid var(--aa-border); background: var(--aa-code-bg); color: var(--aa-fg); border-radius: 8px; cursor: pointer; }
@media (max-width: 900px) {
  body.aa-review-layout { padding-right: 0; }
  #artifact-annotate-panel { top: auto; right: 8px; bottom: 8px; width: min(380px, calc(100vw - 16px)); max-height: 72dvh; }
  #artifact-ui.review-open { right: auto; left: 8px; }
}
@media (max-width: 500px) { #artifact-ui.review-open { display: none; } }
@media (prefers-reduced-motion: reduce) { #artifact-annotate-panel { transition: none; } [data-artifact-annotate] * { animation: none !important; } }
#artifact-annotate-panel .copy-button {
  width: 100%; padding: 12px; border: none; border-radius: 9px; cursor: pointer;
  background: var(--aa-accent); color: var(--aa-bg); font: 600 14px system-ui, sans-serif;
}
#artifact-annotate-panel .copy-button:disabled { opacity: .5; cursor: default; }
#artifact-annotate-popover { padding: 20px; color: var(--aa-fg); }
#artifact-annotate-popover .context-row { display: flex; align-items: baseline; gap: 8px; margin: 14px 0 8px; }
#artifact-annotate-popover .pop-quote { flex: 1; font-size: 12px; line-height: 1.5; color: var(--aa-muted); max-height: 54px; overflow: hidden; overflow-wrap: anywhere; }
#artifact-annotate-popover .intent { display: flex; padding: 3px; margin: 0; border: 1px solid var(--aa-border); border-radius: 9px; background: var(--aa-code-bg); min-width: 0; }
#artifact-annotate-popover .intent label { flex: 1; margin: 0; cursor: pointer; text-align: center; position: relative; }
#artifact-annotate-popover .intent input { position: absolute; width: 1px; height: 1px; opacity: 0; }
#artifact-annotate-popover .intent span { display: block; padding: 7px 4px; border-radius: 6px; font-size: 12px; color: var(--aa-muted); }
#artifact-annotate-popover .intent input:checked + span { background: var(--aa-bg); color: var(--aa-fg); box-shadow: 0 1px 4px rgba(0,0,0,.12); font-weight: 600; }
#artifact-annotate-popover .intent input:focus-visible + span { outline: 2px solid var(--aa-accent); outline-offset: 1px; }
#artifact-annotate-popover textarea {
  display: block; width: 100%; min-height: 112px; resize: vertical;
  font: 14px/1.6 system-ui, sans-serif; padding: 12px; outline: none;
  background: var(--aa-bg); color: var(--aa-fg);
  border: 1px solid var(--aa-border); border-radius: 8px;
}
#artifact-annotate-popover textarea:focus {
  border-color: var(--aa-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--aa-accent) 22%, transparent);
}
#artifact-annotate-popover .preview { min-height: 112px; max-height: 240px; overflow: auto; padding: 12px; border: 1px solid var(--aa-border); border-radius: 8px; }
#artifact-annotate-popover .row { display: flex; align-items: center; gap: 14px; padding: 10px 0; }
#artifact-annotate-popover .secondary { margin-left: auto; font: 600 12px/1.5 system-ui, sans-serif; padding: 7px 12px; border: 1px solid var(--aa-border); border-radius: 7px; background: var(--aa-code-bg); color: var(--aa-fg); cursor: pointer; }
#artifact-annotate-popover .composer-help { display: flex; align-items: baseline; justify-content: space-between; color: var(--aa-muted); font-size: 11px; }
#artifact-annotate-popover .pin-hint { margin: 12px 0 0; color: var(--aa-accent); }
.md-preview p { margin: 0 0 6px; }
.md-preview p:last-child { margin-bottom: 0; }
.md-preview ul, .md-preview ol { margin: 0 0 6px; padding-left: 18px; }
.md-preview h1, .md-preview h2, .md-preview h3, .md-preview h4 { font-size: 13px; margin: 8px 0 4px; }
.md-preview code {
  background: var(--aa-code-bg); border: 1px solid var(--aa-border);
  border-radius: 4px; padding: 0 4px; font: 12px ui-monospace, monospace;
}
.md-preview pre {
  background: var(--aa-code-bg); border: 1px solid var(--aa-border);
  border-radius: 8px; padding: 8px; overflow: auto; margin: 0 0 6px;
}
.md-preview pre code { background: none; border: none; padding: 0; }
.md-preview blockquote {
  border-left: 3px solid var(--aa-border); margin: 0 0 6px;
  padding: 2px 8px; color: var(--aa-muted);
}
.md-preview a { color: var(--aa-accent); }
.md-preview img { max-width: 100%; }
#artifact-annotate-toast {
  position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); z-index: 2147483002;
  background: var(--aa-fg); color: var(--aa-bg); padding: 10px 16px; border-radius: 6px;
  font: 13px system-ui, sans-serif; display: none;
  animation: aa-toast .25s ease;
}
#artifact-feedback-dialog {
  width: min(42rem, calc(100vw - 2rem)); max-height: 90vh; box-sizing: border-box;
  border: 1px solid var(--aa-border); border-radius: 12px; padding: 1.25rem;
  background: var(--aa-bg); color: var(--aa-fg); font: 14px/1.5 system-ui, sans-serif;
}
#artifact-feedback-dialog::backdrop { background: rgba(0,0,0,.5); }
#artifact-feedback-dialog h2 { margin: 0 0 .75rem; font-size: 1.25rem; }
#artifact-feedback-dialog textarea {
  display: block; width: 100%; height: min(42vh, 23rem); box-sizing: border-box; resize: vertical;
  padding: .75rem; font: 13px/1.5 ui-monospace, monospace;
  background: var(--aa-code-bg); color: var(--aa-fg); border: 1px solid var(--aa-border); border-radius: 6px;
}
#artifact-feedback-dialog textarea[hidden] { display: none; }
#artifact-feedback-dialog .feedback-actions { display: flex; flex-wrap: wrap; gap: .75rem; justify-content: flex-end; margin-top: 1rem; }
#artifact-feedback-dialog button { border: 1px solid var(--aa-border); border-radius: 6px; padding: .45rem .8rem; cursor: pointer; color: var(--aa-fg); background: var(--aa-code-bg); }
#artifact-feedback-dialog button:disabled { opacity: .5; cursor: default; }

`;
/** Styles the bridge adds to the artifact document itself. */
const BRIDGE_CSS = `
[data-aa-pin-tab] { outline: 2px dashed var(--accent, #d67858); outline-offset: 4px; cursor: crosshair; }
[data-aa-pin-tab]:hover, [data-aa-pin-tab]:focus { outline-style: solid; }
::highlight(artifact-comment) { background-color: color-mix(in srgb, var(--accent, #d67858) 30%, transparent); }
`;
const BRIDGE_JS = `function aaBridge(channel, opts) {
  var mode = "off", pinning = false, annotations = [], disabled = false;
  var PIN_TARGETS = "img,svg,figure,table,canvas,[data-artifact-anchor]";
  var supportsHighlight = typeof CSS !== "undefined" && CSS.highlights && typeof Highlight !== "undefined";
  function norm(s) { return String(s == null ? "" : s).replace(/\\s+/g, " ").trim(); }
  // The panel's own DOM and the bridge's probe are never part of the document's text.
  function inUi(n) { var el = n && (n.nodeType === 1 ? n : n.parentElement); return !!(el && el.closest && el.closest("[data-artifact-annotate]")); }

  // ── anchoring ───────────────────────────────────────────────────────────
  // Seam rule mirrors the server's tag stripping in feedback.js: a boundary
  // between two text nodes contributes a space iff the nodes live in different
  // block-level subtrees (inline markup joins directly).
  var INLINE_TAGS = { A:1, ABBR:1, B:1, BDI:1, BDO:1, CITE:1, CODE:1, DATA:1, DEL:1, EM:1, I:1, INS:1,
    KBD:1, MARK:1, Q:1, S:1, SMALL:1, SPAN:1, STRONG:1, SUB:1, SUP:1, TIME:1, U:1, WBR:1 };

  function blockOf(el) {
    while (el && el !== document.body && INLINE_TAGS[el.tagName]) el = el.parentElement;
    return el || document.body;
  }

  function textNodes() {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var el = node.parentElement;
        if (!el || inUi(el)) return NodeFilter.FILTER_REJECT;
        var tag = el.tagName;
        if (tag === "SCRIPT" || tag === "STYLE") return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    var out = [], n;
    while ((n = walker.nextNode())) out.push(n);
    return out;
  }

  // Joined visible text plus, per node, its start offset in that text.
  function flowParts() {
    var nodes = textNodes();
    var parts = [];
    var text = "";
    for (var i = 0; i < nodes.length; i++) {
      if (i > 0 && blockOf(nodes[i - 1].parentElement) !== blockOf(nodes[i].parentElement)) text += " ";
      parts.push({ node: nodes[i], start: text.length });
      text += nodes[i].textContent;
    }
    return { text: text, parts: parts };
  }

  function contextAround(range) {
    try {
      var flow = flowParts();
      var sp = null, ep = null;
      for (var i = 0; i < flow.parts.length; i++) {
        if (flow.parts[i].node === range.startContainer) sp = flow.parts[i];
        if (flow.parts[i].node === range.endContainer) ep = flow.parts[i];
      }
      if (!sp || !ep) return { prefix: "", suffix: "" };
      var before = flow.text.slice(0, sp.start) + range.startContainer.textContent.slice(0, range.startOffset);
      var after = range.endContainer.textContent.slice(range.endOffset) +
        flow.text.slice(ep.start + range.endContainer.textContent.length);
      return { prefix: norm(before).slice(-60), suffix: norm(after).slice(0, 60) };
    } catch (_) { return { prefix: "", suffix: "" }; }
  }

  // Find the quote in the visible flow and map it back to a DOM Range.
  // Whitespace-flexible: the normalized target spans element seams.
  function findRange(quote) {
    var target = norm(quote.exact);
    if (!target) return null;
    var flow = flowParts();
    var re = new RegExp(target.split(" ").map(function (w) { return w.replace(/[^\\w]/g, "\\\\$&"); }).join("\\\\s+"), "g");
    var hits = Array.from(flow.text.matchAll(re));
    var m = hits.length === 1 ? hits[0] : hits.find(function (hit) {
      return (!norm(quote.prefix) || norm(flow.text.slice(0, hit.index)).endsWith(norm(quote.prefix))) &&
        (!norm(quote.suffix) || norm(flow.text.slice(hit.index + hit[0].length)).startsWith(norm(quote.suffix)));
    });
    if (!m) return null;
    var startIdx = m.index;
    var endIdx = m.index + m[0].length;
    var sp = null, ep = null;
    for (var i = 0; i < flow.parts.length; i++) {
      var p = flow.parts[i];
      var end = p.start + p.node.textContent.length;
      if (sp === null && p.start <= startIdx && startIdx < end) sp = p;
      if (p.start < endIdx && endIdx <= end) ep = p;
    }
    if (!sp || !ep) return null;
    try {
      var r = document.createRange();
      r.setStart(sp.node, startIdx - sp.start);
      r.setEnd(ep.node, endIdx - ep.start);
      return r;
    } catch (_) { return null; }
  }

  function elementSelector(el) {
    if (el.id) return "#" + CSS.escape(el.id);
    if (el.hasAttribute("data-artifact-anchor")) return "[data-artifact-anchor=" + JSON.stringify(el.getAttribute("data-artifact-anchor")) + "]";
    var bits = [];
    while (el && el !== document.body && bits.length < 5) {
      var n = el.tagName.toLowerCase(), siblings = el.parentElement ? Array.prototype.filter.call(el.parentElement.children, function (x) { return x.tagName === el.tagName; }) : [];
      bits.unshift(n + (siblings.length > 1 ? ":nth-of-type(" + (siblings.indexOf(el) + 1) + ")" : "")); el = el.parentElement;
    }
    return bits.join(" > ");
  }
  function findElement(anchor) {
    try { var matches = document.querySelectorAll(anchor.selector); return matches.length === 1 && !inUi(matches[0]) ? matches[0] : null; } catch (_) { return null; }
  }
  function anchorOf(a) { return a && a.element ? findElement(a.element) : a && a.quote ? findRange(a.quote) : null; }
  function pinTarget(el) {
    return el && el.closest && !inUi(el) && el.closest(PIN_TARGETS);
  }
  function setPinning(active) {
    pinning = active;
    var targets = document.querySelectorAll(PIN_TARGETS);
    for (var i = 0; i < targets.length; i++) {
      var el = targets[i];
      if (inUi(el)) continue;
      if (active && !el.hasAttribute("data-aa-pin-tab")) {
        el.setAttribute("data-aa-pin-tab", el.hasAttribute("tabindex") ? el.getAttribute("tabindex") : "absent"); el.setAttribute("tabindex", "0");
      } else if (!active && el.hasAttribute("data-aa-pin-tab")) {
        var prior = el.getAttribute("data-aa-pin-tab");
        if (prior === "absent") el.removeAttribute("tabindex"); else el.setAttribute("tabindex", prior);
        el.removeAttribute("data-aa-pin-tab");
      }
    }
  }

  function highlight() {
    var hl = supportsHighlight ? new Highlight() : null, stale = [];
    annotations.forEach(function (a) {
      var r = a.quote ? findRange(a.quote) : null;
      if (a.element ? !findElement(a.element) : !!a.quote && !r) stale.push(a.id);
      if (r && hl) hl.add(r);
    });
    if (hl) CSS.highlights.set("artifact-comment", hl);
    channel.send({ type: "stale", ids: stale });
  }

  // Restore the latest saved selection; observing authored defaults never writes.
  function restoreDecisions() {
    document.querySelectorAll("fieldset[data-artifact-decision]").forEach(function (fs) {
      var matching = annotations.filter(function (a) { return a.intent === "decision" && a.decisionId === fs.getAttribute("data-artifact-decision"); });
      var latest = matching.slice(-1)[0];
      fs.querySelectorAll('input[type="radio"],input[type="checkbox"]').forEach(function (input) { input.checked = !!latest && Array.isArray(latest.decisionValues) && latest.decisionValues.indexOf(input.value) !== -1; });
    });
  }
  function applyDisabled() {
    document.querySelectorAll("fieldset[data-artifact-decision] input").forEach(function (input) { input.disabled = disabled; });
  }

  // ── palette ─────────────────────────────────────────────────────────────
  // Host pages may define all, some, or none of the artifact CSS tokens. Honor
  // the tokens that exist, fall back to the page's computed colors, guard
  // bg/fg contrast, and hand the panel plain rgb() values (read back from a
  // canvas pixel, so any CSS color syntax normalizes).
  var probe = document.createElement("span");
  probe.setAttribute("data-artifact-annotate", "");
  probe.hidden = true;
  document.body.appendChild(probe);
  var pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  pixel.canvas.width = pixel.canvas.height = 1;
  function toRgb(v) {
    probe.style.color = ""; probe.style.color = v;
    pixel.clearRect(0, 0, 1, 1); pixel.fillStyle = "#000"; pixel.fillStyle = getComputedStyle(probe).color; pixel.fillRect(0, 0, 1, 1);
    var d = pixel.getImageData(0, 0, 1, 1).data;
    return d[3] === 255 ? "rgb(" + d[0] + ", " + d[1] + ", " + d[2] + ")" : "rgba(" + d[0] + ", " + d[1] + ", " + d[2] + ", " + (d[3] / 255).toFixed(3) + ")";
  }
  function transparent(c) { return !c || /, 0(\\.0+)?\\)$/.test(c); }
  function lum(c) { var m = c.match(/[\\d.]+/g); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; }
  function palette() {
    var styles = getComputedStyle(document.documentElement);
    function tok(name) { return styles.getPropertyValue(name).trim(); }
    var bg = tok("--bg") ? toRgb(tok("--bg")) : "";
    if (transparent(bg)) bg = toRgb(getComputedStyle(document.body).backgroundColor);
    if (transparent(bg)) bg = toRgb(styles.backgroundColor);
    if (transparent(bg)) bg = window.matchMedia("(prefers-color-scheme: dark)").matches ? "rgb(23, 22, 20)" : "rgb(255, 255, 255)";
    var fg = toRgb(tok("--fg") || getComputedStyle(document.body).color || "#111111");
    if (Math.abs(lum(bg) - lum(fg)) < 0.25) fg = lum(bg) < 0.5 ? "rgb(230, 230, 230)" : "rgb(17, 17, 17)";
    var p = { bg: bg, fg: fg, accent: toRgb(tok("--accent") || "#d67858") };
    if (tok("--muted")) p.muted = toRgb(tok("--muted"));
    if (tok("--border")) p.border = toRgb(tok("--border"));
    if (tok("--code-bg")) p.codeBg = toRgb(tok("--code-bg"));
    return p;
  }
  var lastPalette = "";
  function sendPalette() {
    var p = palette(), key = JSON.stringify(p);
    if (key !== lastPalette) { lastPalette = key; channel.send({ type: "palette", palette: p }); }
  }
  // Reader theme and text size live with the panel; report changes, apply what it remembers.
  var html = document.documentElement;
  function readerPrefs() { return JSON.stringify({ theme: html.dataset.readerTheme, size: html.dataset.readerSize }); }
  var lastPrefs = readerPrefs();
  function sendPrefs() {
    var p = readerPrefs();
    if (p !== lastPrefs) { lastPrefs = p; channel.send({ type: "prefs", prefs: JSON.parse(p) }); }
  }
  function applyPrefs(p) {
    if (!p || html.dataset.readerTheme === undefined) return;
    if (p.theme) html.dataset.readerTheme = p.theme;
    if (p.size) html.dataset.readerSize = p.size;
  }
  // Reader theme toggles flip attributes on <html>; recheck after any transition settles.
  if (typeof MutationObserver !== "undefined") new MutationObserver(function () { sendPrefs(); sendPalette(); setTimeout(sendPalette, 350); }).observe(html, { attributes: true });
  var scheme = window.matchMedia("(prefers-color-scheme: dark)");
  if (scheme.addEventListener) scheme.addEventListener("change", sendPalette);

  // ── clips: a PNG of an anchored comment's region, as the reviewer sees it ──
  var shotLib = null;
  function loadShot() { return shotLib || (shotLib = import(opts.shotUrl)); }
  function renderClip(target) {
    if (!opts.shotUrl) return Promise.resolve(null);
    var isRange = typeof Range !== "undefined" && target instanceof Range;
    var node = isRange ? target.commonAncestorContainer : target;
    var el = isRange ? blockOf(node.nodeType === 1 ? node : node.parentElement) : target;
    // Measure everything now, before any await can scroll or reflow the page.
    var box = el.getBoundingClientRect();
    var rects = isRange ? Array.prototype.slice.call(target.getClientRects()) : [];
    // shortcut: blocks taller than 4000px get no clip (canvas limits); render a sub-rect if long sections need one.
    if (!box.width || !box.height || box.height > 4000) return Promise.resolve(null);
    var top = 0, height = box.height;
    if (rects.length) {
      var minY = Math.min.apply(null, rects.map(function (r) { return r.top - box.top; }));
      var maxY = Math.max.apply(null, rects.map(function (r) { return r.bottom - box.top; }));
      top = Math.max(0, minY - 120); height = Math.min(box.height, maxY + 120) - top;
    }
    var scale = Math.min(window.devicePixelRatio || 1, 2, 1600 / box.width, 2400 / height);
    var colors = palette();
    return loadShot().then(function (lib) {
      // The library drops the root's own margins, which revives UA defaults (a <p>'s 1em) inside the image.
      return lib.domToCanvas(el, { scale: scale, backgroundColor: colors.bg, timeout: 5000, style: { margin: "0" },
        filter: function (n) { return !(n.nodeType === 1 && n.hasAttribute("data-artifact-annotate")); } });
    }).then(function (canvas) {
      var ctx = canvas.getContext("2d");
      ctx.globalAlpha = 0.3; ctx.fillStyle = colors.accent;
      rects.forEach(function (r) { ctx.fillRect((r.left - box.left) * scale, (r.top - box.top) * scale, r.width * scale, r.height * scale); });
      var out = canvas;
      if (top > 0 || height < box.height) {
        out = document.createElement("canvas");
        out.width = canvas.width; out.height = Math.max(1, Math.round(height * scale));
        out.getContext("2d").drawImage(canvas, 0, Math.round(top * scale), out.width, out.height, 0, 0, out.width, out.height);
      }
      var png = out.toDataURL("image/png");
      return png.length > 7.5e6 ? null : png;
    }).catch(function () { return null; });
  }

  // ── events ──────────────────────────────────────────────────────────────
  function onSelect() {
    if (mode !== "annotate" || pinning) return;
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    var exact = sel.toString();
    if (!norm(exact)) return;
    var range = sel.getRangeAt(0);
    if (inUi(range.startContainer) || inUi(range.endContainer)) return;
    var ctx = contextAround(range);
    var q = norm(exact);
    if (q.length > 140) q = q.slice(0, 137) + "…";
    channel.send({ type: "select", pending: { exact: exact, prefix: ctx.prefix, suffix: ctx.suffix }, label: '"' + q + '"' });
  }
  function choosePin(target) {
    var el = pinTarget(target);
    if (!pinning || !el) return false;
    setPinning(false);
    var label = el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("data-artifact-anchor") || el.tagName.toLowerCase();
    channel.send({ type: "pin", pending: { element: { selector: elementSelector(el), label: label } }, label: "Pinned: " + label });
    return true;
  }
  document.addEventListener("click", function (e) { if (pinning && choosePin(e.target)) { e.preventDefault(); e.stopPropagation(); } }, true);
  document.addEventListener("keydown", function (e) {
    if (pinning && (e.key === "Enter" || e.key === " ") && choosePin(e.target)) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  document.addEventListener("mouseup", function (e) { if (!inUi(e.target)) setTimeout(onSelect, 0); });
  document.addEventListener("keyup", function (e) { if (e.shiftKey && !inUi(e.target)) onSelect(); });
  document.querySelectorAll("fieldset[data-artifact-decision]").forEach(function (fs) {
    fs.addEventListener("change", function () {
      var legend = fs.querySelector("legend"), values = [], labels = [];
      fs.querySelectorAll('input[type="radio"],input[type="checkbox"]').forEach(function (input) {
        if (!input.checked) return;
        values.push(input.value); var l = input.closest("label"); labels.push(l ? norm(l.textContent) : input.value);
      });
      channel.send({ type: "decision", id: fs.getAttribute("data-artifact-decision"), legend: legend ? norm(legend.textContent) : "Decision", values: values, labels: labels });
    });
  });
  {
    // Escape here would otherwise never reach the panel, which lives in the parent page.
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (pinning) { setPinning(false); channel.send({ type: "pinning", on: false }); } else channel.send({ type: "escape" });
    });
    // Most sites refuse to be framed: open other origins in a new tab instead of inside the frame.
    document.addEventListener("click", function (e) {
      var a = !e.defaultPrevented && e.target.closest && e.target.closest("a[href]");
      if (!a || a.target || a.hasAttribute("download")) return;
      var url;
      try { url = new URL(a.href, location.href); } catch (_) { return; }
      if (!/^https?:$/.test(url.protocol) || url.origin === location.origin) return;
      a.target = "_blank";
      if (!/\\bnoopener\\b/.test(a.rel)) a.rel = (a.rel + " noopener").trim();
    });
  }

  channel.on(function (m) {
    if (!m || typeof m.type !== "string") return;
    if (m.type === "hello") { lastPalette = ""; sendPalette(); channel.send({ type: "ready" }); }
    else if (m.type === "annotations" && Array.isArray(m.list)) { annotations = m.list; highlight(); restoreDecisions(); }
    else if (m.type === "mode") mode = m.annotate ? "annotate" : "off";
    else if (m.type === "pinning") setPinning(!!m.on);
    else if (m.type === "disabled") { disabled = !!m.on; applyDisabled(); }
    else if (m.type === "scroll") {
      var target = anchorOf(m);
      if (!target) channel.send({ type: "scrolled", found: false });
      else (target.scrollIntoView ? target : target.startContainer.parentElement).scrollIntoView({ behavior: "smooth", block: "center" });
    }
    else if (m.type === "capture") {
      var shot = anchorOf(m);
      (shot ? renderClip(shot) : Promise.resolve(null)).then(function (png) { channel.send({ type: "clip", id: m.id, png: png }); });
    }
    else if (m.type === "reload") location.reload();
    else if (m.type === "prefs") applyPrefs(m.prefs);
  });
  sendPalette();
  channel.send({ type: "ready" });
}`;
const PANEL_JS = `function aaPanel(channel, cfg) {
  var SLUG = cfg.slug, REVISION = cfg.revision || "", SHELL = !!cfg.frame;
  var initial = Array.isArray(cfg.annotations) ? cfg.annotations : [];

  var state = {
    mode: "off",
    annotations: initial.slice(),
    editing: null,
    pending: {},
    revision: REVISION,
    saving: Promise.resolve(),
    saveError: false,
    pinning: false,
    copying: false,
    conflict: false,
    pendingSaves: 0,
    baseline: initial.map(clean),
  };
  var bridgeReady = false;

  // ── DOM scaffold ──────────────────────────────────────────────────────────
  var root = document.createElement("div");
  root.setAttribute("data-artifact-annotate", "1");
  document.body.appendChild(root);

  // ── palette ─────────────────────────────────────────────────────────────
  // Colors come from the document side as rgb() values. They are only
  // proposals: anything malformed or unreadable keeps the current colors.
  function rgb(c) { return typeof c === "string" && /^rgba?\\(\\d{1,3}, \\d{1,3}, \\d{1,3}(, [\\d.]+)?\\)$/.test(c) ? c : ""; }
  function lum(c) { var m = c.match(/[\\d.]+/g); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; }
  function applyPalette(p) {
    if (!p || typeof p !== "object") return;
    var bg = rgb(p.bg), fg = rgb(p.fg), host = document.documentElement.style;
    if (!bg || !fg || Math.abs(lum(bg) - lum(fg)) < 0.25) return;
    host.setProperty("--aa-bg", bg);
    host.setProperty("--aa-fg", fg);
    host.setProperty("--aa-accent", rgb(p.accent) || "#d67858");
    [["muted", "--aa-host-muted"], ["border", "--aa-host-border"], ["codeBg", "--aa-host-code-bg"]].forEach(function (k) {
      var v = rgb(p[k[0]]);
      if (v) host.setProperty(k[1], v); else host.removeProperty(k[1]);
    });
  }

  var ui = document.createElement("div");
  ui.id = "artifact-ui";
  root.appendChild(ui);

  var btn = document.createElement("button");
  btn.id = "artifact-annotate-btn";
  ui.appendChild(btn);

  var panel = document.createElement("div");
  panel.id = "artifact-annotate-panel";
  panel.setAttribute("aria-label", "Artifact review");
  panel.innerHTML =
    '<header><h2>Review</h2><a class="compare" href="/api/revision?slug=' + encodeURIComponent(SLUG) + '" target="_blank" rel="noopener">View changes</a><button type="button" class="close" data-close aria-label="Close review">×</button></header>' +
    '<div class="panel-body"><div class="composer-slot"></div><div class="list"></div></div>' +
    '<footer><p class="copy-status" role="status"></p><button type="button" class="copy-button">Copy feedback</button></footer>';
  root.appendChild(panel);

  var popover = document.createElement("div");
  popover.id = "artifact-annotate-popover";
  popover.innerHTML =
    '<p class="hint">Write feedback here, or select text in the document.</p>' +
    '<fieldset class="intent"><legend class="sr-only">Feedback type</legend>' +
    '<label><input type="radio" name="artifact-intent" value="comment" checked><span>Comment</span></label>' +
    '<label><input type="radio" name="artifact-intent" value="question"><span>Question</span></label>' +
    '<label><input type="radio" name="artifact-intent" value="keep"><span>Keep this</span></label></fieldset>' +
    '<div class="context-row"><span class="pop-quote">Whole document</span><button type="button" class="link general" hidden>Clear selection</button></div>' +
    '<textarea aria-label="Comment" maxlength="20000" placeholder="What should change?"></textarea>' +
    '<div class="preview md-preview" style="display:none"></div>' +
    '<div class="row"><button type="button" class="link" data-tab="preview">Preview</button><button type="button" class="link" data-cancel>Clear</button><button type="button" class="secondary" data-add disabled>Add to review</button></div>' +
    '<div class="composer-help"><span>Markdown supported</span><button type="button" class="link pin" aria-pressed="false">Pin a visual</button></div>' +
    '<p class="pin-hint hint" role="status" hidden>Click a highlighted visual in the document. Esc cancels.</p>';
  panel.querySelector(".composer-slot").appendChild(popover);

  var toast = document.createElement("div");
  toast.id = "artifact-annotate-toast";
  toast.setAttribute("role", "status");
  root.appendChild(toast);

  var listEl = panel.querySelector(".list");
  var copyBtn = panel.querySelector(".copy-button");
  var popTextarea = popover.querySelector("textarea");
  var popPreview = popover.querySelector(".preview");
  var popQuote = popover.querySelector(".pop-quote");
  var addBtn = popover.querySelector("[data-add]");

  // ── helpers ─────────────────────────────────────────────────────────────
  function norm(s) { return String(s == null ? "" : s).replace(/\\s+/g, " ").trim(); }
  function newId() { return Date.now().toString(36) + "-" + Math.floor(Math.random() * 1e4); }
  function showToast(msg) {
    toast.textContent = msg; toast.style.display = "block";
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { toast.style.display = "none"; }, 2600);
  }

  function setMode(m) {
    state.mode = m;
    btn.classList.toggle("active", m === "annotate");
    if (m === "off") setPinning(false);
    channel.send({ type: "mode", annotate: m === "annotate" });
    render();
    if (m === "off") btn.focus();
    else (panel.querySelector("[data-edittext]") || popTextarea).focus();
  }

  // ── persistence ───────────────────────────────────────────────────────────
  function clean(a) {
    var out = { id: a.id, comment: a.comment, createdAt: a.createdAt };
    ["quote", "element", "intent", "decisionId", "decisionValues", "reply"].forEach(function (k) {
      if (a[k] !== undefined) out[k] = a[k];
    });
    return out;
  }
  // Each request snapshots state when it starts, rather than when queued. A failed
  // save is never replayed accidentally, and drafts remain editable in this tab.
  function persist() {
    state.pendingSaves++;
    state.saving = state.saving.then(function () {
      if (state.conflict) throw new Error("conflict");
      var payload = state.annotations.map(clean);
      return fetch("/api/annotations", { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: SLUG, annotations: payload, revision: state.revision || undefined }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { r:r, b:b }; }); })
        .then(function (x) {
          if (x.r.status === 409) { state.conflict = true; state.saveError = true; showToast("Review conflict. Copy your unsaved feedback before reloading."); throw new Error("conflict"); }
          if (!x.r.ok) throw new Error("save failed (" + x.r.status + ")");
          state.saveError = false;
          if (Array.isArray(x.b.annotations)) mergeServer(x.b.annotations, x.b.revision, payload);
        });
    }).catch(function (e) { state.saveError = true; if (e.message !== "conflict") showToast("Could not reach the server. Drafts are kept."); }).finally(function () { state.pendingSaves--; updateCopyState(); });
    return state.saving;
  }
  function mergeServer(server, revision, baseline) {
    var base = new Map((baseline || state.baseline).map(function (a) { return [a.id, clean(a)]; }));
    var local = new Map(state.annotations.map(function (a) { return [a.id, a]; }));
    var remote = new Map(server.map(function (a) { return [a.id, a]; }));
    var ids = new Set(Array.from(local.keys()).concat(Array.from(remote.keys()), Array.from(base.keys())));
    var merged = [], conflict = false;
    function same(a, b) { return JSON.stringify(a && clean(a)) === JSON.stringify(b && clean(b)); }
    ids.forEach(function (id) {
      var l = local.get(id), r = remote.get(id), b = base.get(id), value;
      if (same(l, b)) value = r;
      else if (same(r, b) || same(l, r)) value = l;
      else { conflict = true; value = l; }
      if (value) merged.push(value);
    });
    if (conflict) { state.conflict = true; state.saveError = true; showToast("Review conflict. Copy your unsaved feedback before reloading."); return; }
    state.annotations = merged; state.baseline = server.map(clean);
    if (revision) state.revision = revision;
    syncDoc(); render();
  }

  // ── document sync ───────────────────────────────────────────────────────
  // The document gets anchors only: comment text and answers never enter the artifact's window.
  function anchorsOnly(a) {
    var out = { id: a.id };
    ["quote", "element", "intent", "decisionId", "decisionValues"].forEach(function (k) {
      if (a[k] !== undefined) out[k] = a[k];
    });
    return out;
  }
  function syncDoc() { channel.send({ type: "annotations", list: state.annotations.map(anchorsOnly) }); }
  function syncAll() {
    bridgeReady = true;
    syncDoc();
    channel.send({ type: "mode", annotate: state.mode === "annotate" });
    channel.send({ type: "pinning", on: state.pinning });
    channel.send({ type: "disabled", on: state.copying });
  }
  // Selections arrive from the document; take only well-formed anchors.
  function pendingFrom(p) {
    if (!p || typeof p !== "object") return null;
    var text = function (v, max) { return typeof v === "string" && v.length <= max ? v : ""; };
    if (p.element && typeof p.element === "object") {
      var selector = text(p.element.selector, 2000), label = text(p.element.label, 1000);
      return selector.trim() && label.trim() ? { element: { selector: selector, label: label } } : null;
    }
    var exact = text(p.exact, 20000);
    return norm(exact) ? { exact: exact, prefix: text(p.prefix, 1000), suffix: text(p.suffix, 1000) } : null;
  }

  // ── composer ────────────────────────────────────────────────────────────
  function resetComposer() {
    state.pending = {}; popTextarea.value = "";
    popQuote.textContent = "Whole document";
    panel.querySelector(".general").hidden = true;
    popover.querySelector('input[value="comment"]').checked = true;
    updateIntent(); setTab("write"); updateCopyState();
  }
  function updateIntent() {
    var intent = popover.querySelector('input[name="artifact-intent"]:checked').value;
    popTextarea.placeholder = intent === "question" ? "What would you like explained?" : intent === "keep" ? "What should stay unchanged?" : "What should change?";
  }
  function updateCopyState() {
    var typed = !!popTextarea.value.trim();
    var count = state.annotations.length + (typed ? 1 : 0);
    copyBtn.disabled = state.copying || count === 0 || state.editing !== null;
    copyBtn.textContent = "Copy feedback" + (count ? " (" + count + ")" : "");
    addBtn.disabled = state.copying || !typed || state.editing !== null;
    panel.querySelector(".copy-status").textContent = state.conflict ? "Another tab changed this review. Copy your feedback before reloading." : state.saveError ? "Could not save. You can still copy your feedback." : state.editing !== null ? "Save or cancel your edit before copying." : "Feedback is never sent automatically.";
  }

  var previewTimer = null;
  function setTab(which) {
    var preview = which === "preview", toggle = popover.querySelector("[data-tab]");
    toggle.setAttribute("data-tab", preview ? "write" : "preview");
    toggle.textContent = preview ? "Write" : "Preview";
    popTextarea.style.display = preview ? "none" : "";
    popPreview.style.display = preview ? "block" : "none";
    if (preview) renderPreview();
  }

  function renderPreview() {
    fetch("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markdown: popTextarea.value }),
    }).then(function (r) { return r.json(); })
      .then(function (b) {
        if (popPreview.style.display !== "none") popPreview.innerHTML = typeof b.html === "string" ? b.html : "";
      })
      .catch(function () {});
  }

  // Render a panel comment's markdown once; re-render on cache miss only.
  function renderCommentHtml(a) {
    if (a._html !== undefined && a._html !== null) return;
    if (a._html === null) return; // in flight
    a._html = null;
    fetch("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markdown: a.comment }),
    }).then(function (r) { return r.json(); })
      .then(function (b) { a._html = typeof b.html === "string" ? b.html : ""; render(); })
      .catch(function () { a._html = undefined; });
  }

  function addPending() {
    var comment = String(popTextarea.value || "").trim();
    if (state.copying || state.editing !== null || !comment || !state.pending) return;
    var a = { id: newId(), comment: comment, createdAt: new Date().toISOString(), intent: popover.querySelector('input[name="artifact-intent"]:checked').value };
    if (state.pending.exact) {
      a.quote = { exact: state.pending.exact };
      if (state.pending.prefix) a.quote.prefix = state.pending.prefix;
      if (state.pending.suffix) a.quote.suffix = state.pending.suffix;
    }
    if (state.pending.element) a.element = state.pending.element;
    state.annotations.push(a);
    state.editing = null;
    resetComposer(); syncDoc(); render(); persist();
    captureClip(a);
  }

  // ── clips: the document renders the PNG, the panel uploads it ─────────────
  var clipWaits = {};
  // A clip is a nicety: failures are silent and never block or fail the review.
  function captureClip(a) {
    if (!a.quote && !a.element) return;
    new Promise(function (done) {
      clipWaits[a.id] = done;
      setTimeout(function () { if (clipWaits[a.id] === done) { delete clipWaits[a.id]; done(null); } }, 10000);
      channel.send({ type: "capture", id: a.id, quote: a.quote, element: a.element });
    }).then(function (png) {
      if (!png) return;
      // Queued behind the save that wrote this comment, so the server knows its id.
      state.saving = state.saving.then(function () {
        return fetch("/api/clips", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug: SLUG, id: a.id, png: png }) });
      }).catch(function () {});
      return state.saving;
    }).catch(function () {});
  }
  function openComposer(pending, label) {
    if (popTextarea.value.trim() && pending && (pending.exact || pending.element)) {
      showToast("Add or clear your comment before choosing a passage or visual."); return;
    }
    state.pending = pending || {};
    popQuote.textContent = label || "Whole document";
    panel.querySelector(".general").hidden = !state.pending.exact && !state.pending.element;
    setTab("write"); popTextarea.focus();
  }
  function setPinning(active, fromDoc) {
    state.pinning = active;
    var pin = panel.querySelector(".pin");
    pin.classList.toggle("active", active);
    pin.setAttribute("aria-pressed", String(active));
    pin.textContent = active ? "Cancel pin" : "Pin a visual";
    panel.querySelector(".pin-hint").hidden = !active;
    if (!fromDoc) channel.send({ type: "pinning", on: active });
  }

  // ── render ────────────────────────────────────────────────────────────────
  function render() {
    btn.innerHTML = "Review" + badge(state.annotations.length);
    var isOpen = state.mode === "annotate";
    panel.classList.toggle("open", isOpen);
    btn.setAttribute("aria-expanded", String(isOpen));
    ui.classList.toggle("review-open", isOpen);
    if (SHELL) document.body.classList.toggle("aa-frame-narrow", isOpen);
    else document.body.classList.toggle("aa-review-layout", isOpen && !!document.querySelector("style[data-base]"));
    function item(a) {
      var i = state.annotations.indexOf(a), anchor = a.quote ? '"' + escapeHtml(a.quote.exact) + '"' : a.element ? "Visual: " + escapeHtml(a.element.label || a.element.selector) : "Whole document";
      var intent = '<span class="intent-label">' + escapeHtml(a.intent === "keep" ? "Keep this" : a.intent === "question" ? "Question" : a.intent === "decision" ? "Decision" : "Comment") + '</span>';
      var body = state.editing === i ? '<textarea aria-label="Edit comment" maxlength="20000" data-edittext>' + escapeHtml(a.comment) + '</textarea><div class="actions"><button type="button" class="link" data-editsave="' + i + '">Save</button><button type="button" class="link" data-editcancel>Cancel</button></div>' : '<div class="comment md-preview">' + (a._html || escapeHtml(a.comment)) + '</div>';
      // Decisions change only through their choices on the page, so comment and decisionValues stay in sync.
      if (state.editing !== i) body += '<div class="actions">' + (a.intent === "decision" ? "" : '<button type="button" class="link" data-edit="' + i + '">Edit</button>') + '<button type="button" class="link" data-del="' + i + '">Delete</button></div>';
      if (a.reply) body += '<div class="reply">' + escapeHtml("Reply: " + a.reply) + '</div>';
      var location = a.quote || a.element ? '<button type="button" class="quote link" data-scroll="' + i + '">' + anchor + '</button>' : '<div class="quote">' + anchor + '</div>';
      return '<div class="item" data-i="' + i + '"><div class="item-meta">' + intent + (a._stale ? '<span class="stale">Original content changed</span>' : '') + '</div>' + location + body + '</div>';
    }
    var editInput = listEl.querySelector("[data-edittext]");
    var editValue = editInput ? editInput.value : null;
    var editFocused = editInput && document.activeElement === editInput;
    listEl.innerHTML = state.annotations.length ? '<h3 class="list-heading">Review entries <span>' + state.annotations.length + '</span></h3>' + state.annotations.map(item).join("") : '<div class="empty"><strong>Your review starts here</strong><p>Add comments or copy the text in the composer directly.</p></div>';
    if (editValue !== null && listEl.querySelector("[data-edittext]")) { var restored = listEl.querySelector("[data-edittext]"); restored.value = editValue; if (editFocused) restored.focus(); }
    updateCopyState();
    popover.querySelectorAll("input,textarea,button").forEach(function (control) { if (control !== addBtn) control.disabled = state.copying; });
    channel.send({ type: "disabled", on: state.copying });
    state.annotations.forEach(renderCommentHtml);
  }

  function badge(n) { return n > 0 ? ' <span class="badge">' + n + "</span>" : ""; }
  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  // ── clipboard export ──────────────────────────────────────────────────────
  var feedbackDialog, feedbackText, feedbackStatus, retryCopy;
  {
    feedbackDialog = document.createElement("dialog");
    feedbackDialog.id = "artifact-feedback-dialog";
    feedbackDialog.setAttribute("aria-labelledby", "artifact-feedback-title");
    feedbackDialog.innerHTML = '<h2 id="artifact-feedback-title">Copy feedback</h2>' +
      '<p class="feedback-status" role="status" aria-live="polite"></p>' +
      '<textarea readonly aria-label="Feedback (Markdown)" spellcheck="false" hidden></textarea>' +
      '<div class="feedback-actions"><button type="button" class="copy-button" data-copy-again disabled>Copy again</button>' +
      '<form method="dialog"><button type="submit" autofocus>Close</button></form></div>';
    root.appendChild(feedbackDialog);
    feedbackText = feedbackDialog.querySelector("textarea");
    feedbackStatus = feedbackDialog.querySelector(".feedback-status");
    retryCopy = feedbackDialog.querySelector("[data-copy-again]");
    retryCopy.addEventListener("click", copyAgain);
    feedbackDialog.addEventListener("close", function () { if (!copyBtn.disabled) copyBtn.focus(); });
  }

  function setClipboardResult(copied) {
    feedbackStatus.textContent = copied ? "Feedback copied. Paste it into any agent or chat." :
      "The clipboard is not available. Copy the selected Markdown manually and paste it into any agent or chat.";
    if (!copied && feedbackDialog.open) { feedbackText.focus(); feedbackText.select(); }
  }

  async function copyAgain() {
    if (retryCopy.disabled) return;
    retryCopy.disabled = true;
    feedbackStatus.textContent = "Copying feedback…";
    try {
      var clipboard = navigator.clipboard;
      if (clipboard && typeof clipboard.writeText === "function") await clipboard.writeText(feedbackText.value);
      else if (clipboard && typeof clipboard.write === "function" && typeof ClipboardItem === "function") {
        await clipboard.write([new ClipboardItem({ "text/plain": new Blob([feedbackText.value], { type: "text/plain" }) })]);
      } else throw new Error("Clipboard unavailable");
      setClipboardResult(true);
    } catch (_) { setClipboardResult(false); }
    finally { retryCopy.disabled = false; }
  }

  async function copyFeedback() {
    if (state.copying || state.editing !== null) return;
    if (popTextarea.value.trim()) addPending();
    if (!state.annotations.length) return;
    state.copying = true;
    render();
    feedbackText.value = "";
    feedbackText.hidden = true;
    retryCopy.disabled = true;
    feedbackStatus.textContent = "Preparing feedback…";
    feedbackDialog.showModal();

    var prepared = fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: SLUG, annotations: state.annotations.map(clean) }),
    }).then(function (response) {
      return response.json().then(function (body) {
        if (!response.ok || typeof body.feedback !== "string") throw new Error(body.error || "Invalid feedback");
        feedbackText.value = body.feedback;
        feedbackText.hidden = false;
        feedbackStatus.textContent = "Copying feedback…";
        return body.feedback;
      });
    });
    // Safari requires clipboard.write inside the original click, before the HTTP response.
    // A promise-valued ClipboardItem lets the Markdown arrive without losing that gesture.
    var write = (async function () {
      var clipboard = navigator.clipboard;
      if (clipboard && typeof clipboard.write === "function" && typeof ClipboardItem === "function") {
        var blob = prepared.then(function (text) { return new Blob([text], { type: "text/plain" }); });
        blob.catch(function () {}); // write may reject before consuming the item
        await clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      } else if (clipboard && typeof clipboard.writeText === "function") {
        await clipboard.writeText(await prepared);
      } else throw new Error("Clipboard unavailable");
    })().then(function () { return true; }, function () { return false; });
    try {
      await prepared;
      setClipboardResult(await write);
      retryCopy.disabled = false;
    } catch (_) {
      feedbackStatus.textContent = "Feedback could not be prepared. Keep this page open and try again.";
    } finally { state.copying = false; render(); }
  }

  // ── decisions ───────────────────────────────────────────────────────────
  // Decisions are ordinary review entries, built from what the document reports.
  function decisionAnnotation(info) {
    if (state.copying || typeof info.id !== "string" || !info.id || info.id.length > 200) return;
    var list = function (v) { return Array.isArray(v) ? v.slice(0, 100).map(function (x) { return String(x).slice(0, 1000); }) : []; };
    var id = info.id, values = list(info.values), labels = list(info.labels);
    var old = state.annotations.find(function (a) { return a.intent === "decision" && a.decisionId === id; });
    var comment = String(info.legend || "Decision").slice(0, 1000) + ": " + (values.length ? labels.join(", ") + " (" + values.join(", ") + ")" : "None selected");
    comment = comment.slice(0, 20000);
    if (old) { old.comment = comment; old.decisionValues = values; old._html = undefined; } else state.annotations.push({ id:newId(), comment:comment, createdAt:new Date().toISOString(), intent:"decision", decisionId:id, decisionValues:values });
    persist(); render();
  }

  // ── events ─────────────────────────────────────────────────────────────
  btn.addEventListener("click", function () {
    setMode(state.mode === "annotate" ? "off" : "annotate");
  });
  panel.addEventListener("click", function (e) {
    var t = e.target;
    if (state.copying) return;
    if (t.hasAttribute("data-close")) { setMode("off"); btn.focus(); return; }
    if (t.classList.contains("general") && !t.classList.contains("reload-artifact")) { openComposer({}); return; }
    if (t.classList.contains("pin")) { setPinning(!state.pinning); showToast(state.pinning ? "Click or press Enter on an element to pin it" : "Pinning cancelled"); return; }
    var scroll = t.getAttribute("data-scroll");
    if (scroll != null) { var a0 = state.annotations[parseInt(scroll, 10)]; if (a0) channel.send({ type: "scroll", quote: a0.quote, element: a0.element }); return; }
    var del = t.getAttribute("data-del");
    if (del != null) {
      state.annotations.splice(parseInt(del, 10), 1);
      state.editing = null;
      syncDoc(); render(); persist();
      return;
    }
    var edit = t.getAttribute("data-edit");
    if (edit != null) {
      var editable = state.annotations[parseInt(edit, 10)];
      if (!editable || editable.intent === "decision") return;
      state.editing = parseInt(edit, 10);
      render();
      return;
    }
    if (t.hasAttribute("data-editcancel")) {
      state.editing = null;
      render();
      return;
    }
    var save = t.getAttribute("data-editsave");
    if (save != null) {
      var i = parseInt(save, 10);
      var ta = panel.querySelector("[data-edittext]");
      var comment = ta ? String(ta.value).trim() : "";
      if (comment && state.annotations[i] && state.annotations[i].intent !== "decision") {
        state.annotations[i].comment = comment;
        state.annotations[i]._html = undefined;
        persist();
      }
      state.editing = null;
      render();
    }
  });
  copyBtn.addEventListener("click", copyFeedback);
  popover.addEventListener("click", function (e) {
    var t = e.target;
    if (state.copying) return;
    if (t.hasAttribute("data-cancel")) { resetComposer(); return; }
    if (t.hasAttribute("data-add")) { addPending(); return; }
    var tab = t.getAttribute("data-tab");
    if (tab) setTab(tab);
  });
  popover.addEventListener("change", updateIntent);
  popTextarea.addEventListener("input", function () {
    updateCopyState();
    if (popPreview.style.display === "none") return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, 200);
  });
  popTextarea.addEventListener("keydown", function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); addPending(); }
  });
  function escape() {
    if (feedbackDialog && feedbackDialog.open) return;
    if (state.pinning) { setPinning(false); return; }
    if (state.editing != null) { state.editing = null; render(); return; }
    if (state.mode === "annotate") setMode("off");
  }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") escape(); });

  // ── messages from the document ────────────────────────────────────────────
  // Everything here is a proposal from content the agent wrote: it can offer an
  // anchor, a decision, or a screenshot, but never comment text or clipboard access.
  channel.on(function (m) {
    if (!m || typeof m.type !== "string") return;
    if (m.type === "ready") { syncAll(); if (SHELL) channel.send({ type: "prefs", prefs: readerPrefs() }); }
    else if (m.type === "palette") applyPalette(m.palette);
    else if (m.type === "prefs" && SHELL) storeReaderPrefs(m.prefs);
    else if (m.type === "select" || m.type === "pin") {
      if (state.copying || state.mode !== "annotate") return;
      if (m.type === "pin") setPinning(false, true);
      var pending = pendingFrom(m.pending);
      if (pending) openComposer(pending, String(m.label || "").slice(0, 200));
    }
    else if (m.type === "pinning" && !m.on) setPinning(false, true);
    else if (m.type === "escape") escape();
    else if (m.type === "decision") decisionAnnotation(m);
    else if (m.type === "stale" && Array.isArray(m.ids)) { state.annotations.forEach(function (a) { a._stale = m.ids.indexOf(a.id) !== -1; }); render(); }
    else if (m.type === "clip") {
      var done = clipWaits[m.id];
      if (!done) return;
      delete clipWaits[m.id];
      done(typeof m.png === "string" && m.png.indexOf("data:image/png;base64,") === 0 ? m.png : null);
    }
    else if (m.type === "scrolled" && !m.found) showToast("Anchor is no longer in this artifact.");
  });

  // Reader preferences live out here, on one origin, so a theme picked in one artifact carries to the next.
  var READER_PREFS = { theme: ["light", "dark"], size: ["normal", "large"] };
  function readerPrefs() {
    var p = {};
    Object.keys(READER_PREFS).forEach(function (k) {
      try { var v = localStorage.getItem("artifacts.reader." + k); if (READER_PREFS[k].indexOf(v) !== -1) p[k] = v; } catch (_) {}
    });
    return p;
  }
  function storeReaderPrefs(p) {
    Object.keys(READER_PREFS).forEach(function (k) {
      if (p && READER_PREFS[k].indexOf(p[k]) !== -1) try { localStorage.setItem("artifacts.reader." + k, p[k]); } catch (_) {}
    });
  }

  // Reloading the document never touches the review: drafts live out here.
  function reloadFrame() {
    if (!SHELL) return;
    if (bridgeReady) { bridgeReady = false; channel.send({ type: "reload" }); }
    else if (cfg.frame.getAttribute("src")) cfg.frame.src = cfg.frame.src;
  }
  if (window.__artifactEvents) {
    window.__artifactEvents.on(SLUG, "reload", function (e) { if (e.data === SLUG || e.data === "*") reloadFrame(); });
    window.__artifactEvents.on(SLUG, "annotations", function (e) {
      if (e.data !== SLUG) return;
      state.saving = state.saving.then(function () {
        return fetch("/api/annotations?slug=" + encodeURIComponent(SLUG)).then(function (r) { if (!r.ok) throw new Error("refresh failed"); return r.json(); }).then(function (b) {
          if (Array.isArray(b.annotations)) mergeServer(b.annotations, b.revision);
        });
      }).catch(function () { showToast("Could not refresh the review. Your drafts are unchanged."); });
    });
  }
  function hasUnsavedWork() { return state.copying || state.pendingSaves > 0 || state.saveError || state.editing !== null || (state.pending && popTextarea.value.trim()); }
  window.addEventListener("beforeunload", function (e) { if (hasUnsavedWork()) { e.preventDefault(); e.returnValue = ""; } });

  // ── boot ────────────────────────────────────────────────────────────────
  btn.setAttribute("aria-controls", panel.id);
  render();
  channel.send({ type: "hello" });
  if (SHELL) cfg.frame.addEventListener("load", function () { channel.send({ type: "hello" }); });

}`;
/** `<` escaped so a `</script>` inside any comment or quote cannot close the tag. */
function scriptJson(value) {
    return value.replace(/</g, '\\u003c');
}
function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function beforeBodyClose(html, snippet) {
    const bodyClose = Array.from(html.matchAll(/<\/body\s*>/gi)).at(-1)?.index ?? -1;
    return bodyClose !== -1 ? html.slice(0, bodyClose) + snippet + html.slice(bodyClose) : html + snippet;
}
/**
 * The live review page: the panel on the server's origin, the artifact in an
 * iframe on its own origin, `contentOrigin`, or (where the browser can't
 * resolve that host) at `fallbackUrl`, sandboxed into an opaque origin. The
 * sandbox keeps the artifact from navigating this page; the separate origin
 * keeps it from calling the API or reading other artifacts.
 */
export function renderShell(opts) {
    return `<!DOCTYPE html>
<html lang="en" class="aa-shell">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(opts.title)}</title>
<style>${PANEL_CSS}</style>
</head>
<body>
<iframe id="artifact-frame" title="${escapeHtml(opts.title)}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads" allow="clipboard-write; fullscreen"></iframe>
<script>
(function () {
  ${EVENT_HUB_JS}
  ${PANEL_JS}
  var frame = document.getElementById("artifact-frame"), CONTENT_ORIGIN = null, OWN_ORIGIN = ${JSON.stringify(opts.contentOrigin)};
  var channel = {
    send: function (m) {
      if (CONTENT_ORIGIN) try { frame.contentWindow.postMessage({ aa: m }, CONTENT_ORIGIN === "null" ? "*" : CONTENT_ORIGIN); } catch (_) {}
    },
    on: function (fn) {
      window.addEventListener("message", function (e) {
        if (CONTENT_ORIGIN && e.source === frame.contentWindow && e.origin === CONTENT_ORIGIN && e.data && e.data.aa) fn(e.data.aa);
      });
    },
  };
  aaPanel(channel, { slug: ${JSON.stringify(opts.slug)}, static: false, revision: ${JSON.stringify(opts.revision)}, annotations: ${scriptJson(opts.annotationsJson)}, frame: frame });
  // Each artifact gets its own origin on <label>.localhost. A browser that can't
  // resolve that (Safari) gets the shared host, sandboxed into an opaque origin.
  function start(own) {
    CONTENT_ORIGIN = own ? OWN_ORIGIN : "null";
    if (!own) frame.setAttribute("sandbox", frame.getAttribute("sandbox").replace("allow-same-origin ", ""));
    frame.src = own ? ${JSON.stringify(opts.contentUrl)} : ${JSON.stringify(opts.fallbackUrl)};
  }
  var known = null;
  try { known = sessionStorage.getItem("aa-own-origin"); } catch (_) {}
  if (known) start(true);
  else Promise.race([
    fetch(OWN_ORIGIN + "/_artifacts/ping", { mode: "no-cors", cache: "no-store" }).then(function () { return true; }, function () { return false; }),
    new Promise(function (r) { setTimeout(r, 1500, false); }),
  ]).then(function (own) {
    if (own) try { sessionStorage.setItem("aa-own-origin", "1"); } catch (_) {}
    start(own);
  });
})();
</script>
</body>
</html>`;
}
/**
 * The document half for the live page. Inert when the artifact is opened on
 * its own rather than inside the review page on `parentOrigin`.
 */
export function injectBridge(html, parentOrigin) {
    return beforeBodyClose(html, `
<style data-artifact-bridge>${BRIDGE_CSS}</style>
<script data-artifact-bridge>
(function () {
  if (window.parent === window) return;
  var PARENT_ORIGIN = ${JSON.stringify(parentOrigin)};
  var channel = {
    send: function (m) { window.parent.postMessage({ aa: m }, PARENT_ORIGIN); },
    on: function (fn) {
      window.addEventListener("message", function (e) {
        if (e.source === window.parent && e.origin === PARENT_ORIGIN && e.data && e.data.aa) fn(e.data.aa);
      });
    },
  };
  ${BRIDGE_JS}
  aaBridge(channel, { local: false, shotUrl: "/_artifacts/modern-screenshot.mjs" });
})();
</script>`);
}
