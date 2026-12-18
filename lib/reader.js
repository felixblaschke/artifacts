/** Markdown-only document layout: GitHub Markdown styling, outline and code-copy buttons. */
import { readFileSync } from 'node:fs';
import { READER_CSS } from './reader-styles.js';
import { schemeTokens } from './styles.js';
const GITHUB_MARKDOWN_CSS = readFileSync(new URL('../node_modules/github-markdown-css/github-markdown.css', import.meta.url), 'utf8');
/** Keep the base tokens (diagrams, diffs, syntax colors) aligned with GitHub's palette. */
const LIGHT = `${schemeTokens('light')}
  --bg:#ffffff;--fg:#1f2328;--muted:#59636e;--border:#d1d9e0;--code-bg:#f6f8fa;--accent:#0969da;`;
const DARK = `${schemeTokens('dark')}
  --bg:#0d1117;--fg:#f0f6fc;--muted:#9198a1;--border:#3d444d;--code-bg:#151b23;--accent:#4493f8;`;
/** The reader's font; diagrams are measured for it when they render. */
export const READER_FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif,"Apple Color Emoji","Segoe UI Emoji"';
export const READER_STYLES = `<style data-reader>
/* github-markdown-css 5.9.0, (c) Sindre Sorhus, MIT */
${GITHUB_MARKDOWN_CSS}
:root[data-artifact-reader]{${LIGHT}color-scheme:light dark;--reader-font:${READER_FONT};}
@media(prefers-color-scheme:dark){:root[data-artifact-reader]{${DARK}}}
${READER_CSS}
</style>`;
export const READER_ATTRIBUTES = 'data-artifact-reader';
export function readerBody(title, bodyHtml) {
    const heading = /<h1\b/i.test(bodyHtml) ? '' : `<h1>${escape(title)}</h1>`;
    return `<main class="reader-layout">
<button type="button" class="reader-outline-toggle" aria-label="Open outline" aria-controls="reader-outline" hidden><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M5.75 2.5h8.5a.75.75 0 0 1 0 1.5h-8.5a.75.75 0 0 1 0-1.5Zm0 5h8.5a.75.75 0 0 1 0 1.5h-8.5a.75.75 0 0 1 0-1.5Zm0 5h8.5a.75.75 0 0 1 0 1.5h-8.5a.75.75 0 0 1 0-1.5ZM2 14a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm1-6a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM2 4a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg></button>
<nav class="reader-outline" id="reader-outline" aria-labelledby="reader-outline-title" hidden><header><h2 id="reader-outline-title">Outline</h2><button type="button" class="reader-outline-close" aria-label="Close outline"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.749.749 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L8 9.06l-3.22 3.22a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/></svg></button></header><ol></ol></nav>
<article class="markdown-body reader-prose">${heading}${bodyHtml}<footer class="artifact-footer" hidden></footer></article>
</main>`;
}
function escape(value) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
export const READER_SCRIPT = `<script data-reader-controls>
(function () {
  var prose = document.querySelector('.reader-prose');
  if (!prose) return;
  var nav = document.querySelector('.reader-outline');
  var headings = Array.from(prose.querySelectorAll('h1,h2,h3')).filter(function (heading) { return !heading.closest('.artifact-mermaid, .d2h-wrapper'); });
  var links = new Map();
  headings.forEach(function (heading) {
    if (!heading.id) {
      var base = 'reader-' + (heading.textContent.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section');
      var id = base, n = 2;
      while (document.getElementById(id)) id = base + '-' + n++;
      heading.id = id;
    }
    var item = document.createElement('li'), link = document.createElement('a');
    item.dataset.depth = heading.tagName.slice(1);
    link.href = '#' + encodeURIComponent(heading.id);
    link.textContent = heading.textContent;
    item.appendChild(link); nav.querySelector('ol').appendChild(item); links.set(heading, link);
  });
  function current(heading) {
    links.forEach(function (link, target) {
      if (target === heading) {
        link.setAttribute('aria-current', 'location');
        var list = nav.querySelector('ol'), top = link.offsetTop - list.offsetTop;
        if (top < list.scrollTop || top + link.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top - list.clientHeight / 2;
      } else link.removeAttribute('aria-current');
    });
  }
  // Top level of the outline is the shallowest heading used, so documents that start at h2 are not indented.
  var top = Math.min.apply(null, headings.map(function (heading) { return Number(heading.tagName.slice(1)); }));
  links.forEach(function (link) { var item = link.parentElement; item.dataset.depth = String(Number(item.dataset.depth) - top + 1); });
  var toggle = document.querySelector('.reader-outline-toggle');
  function stored() { try { return localStorage.getItem('artifacts.reader.outline'); } catch (_) { return null; } }
  function setOpen(open, remember) {
    nav.hidden = !open; toggle.hidden = open;
    document.documentElement.classList.toggle('reader-outline-open', open);
    if (remember) try { localStorage.setItem('artifacts.reader.outline', open ? 'open' : 'closed'); } catch (_) {}
  }
  if (headings.length > 1) {
    var choice = stored();
    setOpen(choice === 'open', false);
    toggle.addEventListener('click', function () { setOpen(true, true); nav.querySelector('.reader-outline-close').focus(); });
    nav.querySelector('.reader-outline-close').addEventListener('click', function () { setOpen(false, true); toggle.focus(); });
    current(headings[0]);
    if (typeof IntersectionObserver !== 'undefined') {
      var visible = new Set();
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) { if (entry.isIntersecting) visible.add(entry.target); else visible.delete(entry.target); });
        var first = headings.find(function (heading) { return visible.has(heading); });
        if (first) current(first);
      }, { rootMargin: '-80px 0px -55% 0px' });
      headings.forEach(function (heading) { observer.observe(heading); });
    }
  }

  prose.querySelectorAll('pre > code').forEach(function (code) {
    var pre = code.parentElement;
    if (pre.closest('.artifact-mermaid, .d2h-wrapper, .reader-code')) return;
    var wrapper = document.createElement('div'), header = document.createElement('div');
    var label = document.createElement('span'), copy = document.createElement('button');
    var match = code.className.match(/(?:^|\\s)language-([^\\s]+)/);
    var language = match ? match[1] : 'Code';
    wrapper.className = 'reader-code'; header.className = 'reader-code-header'; label.textContent = language;
    copy.type = 'button'; copy.textContent = 'Copy'; copy.dataset.readerCopy = '';
    copy.setAttribute('aria-label', 'Copy ' + language + ' code'); copy.setAttribute('aria-live', 'polite');
    copy.addEventListener('click', async function () {
      copy.disabled = true;
      try { await navigator.clipboard.writeText(code.textContent); copy.textContent = 'Copied'; }
      catch (_) { copy.textContent = 'Select code to copy'; }
      copy.setAttribute('aria-label', copy.textContent);
      copy.disabled = false;
      setTimeout(function () { copy.textContent = 'Copy'; copy.setAttribute('aria-label', 'Copy ' + language + ' code'); }, 2400);
    });
    pre.before(wrapper); header.append(label, copy); wrapper.append(header, pre);
  });
  prose.querySelectorAll('table:not(.d2h-diff-table)').forEach(function (table) {
    if (table.closest('.d2h-wrapper, .reader-table')) return;
    var wrapper = document.createElement('div'); wrapper.className = 'reader-table';
    wrapper.tabIndex = 0; wrapper.setAttribute('role', 'region'); wrapper.setAttribute('aria-label', 'Scrollable table');
    table.before(wrapper); wrapper.appendChild(table);
  });
})();
</script>`;
