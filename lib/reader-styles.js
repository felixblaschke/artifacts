export const READER_CSS = `
[data-artifact-reader] body { margin: 0; background: var(--bgColor-default, var(--bg)); }
[data-artifact-reader] .markdown-body { min-width: 0; }
[data-artifact-reader] .markdown-body ::selection { background: color-mix(in srgb, var(--accent) 28%, transparent); }

.reader-layout { box-sizing: border-box; max-width: 980px; margin: 0 auto; padding: 45px; }
/* Outline: floating pane on the right, styled after GitHub's file outline. */
.reader-outline { position: fixed; top: 24px; right: 24px; z-index: 900; display: flex; flex-direction: column; box-sizing: border-box; width: 300px; max-height: calc(100vh - 120px); padding: 16px 8px 8px; background: var(--bgColor-default, var(--bg)); color: var(--fgColor-default, var(--fg)); font: 14px/1.5 var(--reader-font); }
.reader-outline[hidden], .reader-outline-toggle[hidden] { display: none; }
.reader-outline header { display: flex; align-items: center; justify-content: space-between; padding: 0 8px 8px 16px; }
.reader-outline h2 { margin: 0; padding: 0; border: 0; color: inherit; font-size: 14px; font-weight: 600; line-height: 1.5; letter-spacing: 0; }
.reader-outline ol { margin: 0; padding: 0 0 0 8px; overflow: auto; list-style: none; }
.reader-outline li { position: relative; margin: 0; }
.reader-outline li[data-depth="2"] a { padding-left: 32px; }
.reader-outline li[data-depth="3"] a { padding-left: 48px; }
.reader-outline a { position: relative; display: block; padding: 6px 8px 6px 16px; border-radius: 6px; color: inherit; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.reader-outline a:hover { background: var(--bgColor-muted, var(--code-bg)); }
.reader-outline a[aria-current] { background: var(--bgColor-muted, var(--code-bg)); font-weight: 600; }
.reader-outline li:has(> a[aria-current])::before { content: ""; position: absolute; top: 6px; bottom: 6px; left: -8px; width: 4px; border-radius: 6px; background: var(--fgColor-accent, var(--accent)); }
.reader-outline :is(button, a):focus-visible { outline: 2px solid var(--fgColor-accent, var(--accent)); outline-offset: -2px; }
.reader-outline-close, .reader-outline-toggle { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--fgColor-muted, var(--muted)); cursor: pointer; }
.reader-outline-close:hover { background: var(--bgColor-muted, var(--code-bg)); color: var(--fg); }
.reader-outline-toggle { position: fixed; top: 24px; right: 24px; z-index: 900; border: 1px solid var(--borderColor-default, var(--border)); background: var(--bgColor-default, var(--bg)); }
.reader-outline-toggle:hover { background: var(--bgColor-muted, var(--code-bg)); color: var(--fg); }
/* Make room for the pane when the window is wide enough, otherwise it floats over the text. */
@media (min-width: 1280px) { .reader-outline-open .reader-layout { margin-right: max(348px, calc((100vw - 980px) / 2)); margin-left: max(0px, calc((100vw - 980px - 348px) / 2)); } }
.markdown-body :is(h1,h2,h3,h4,h5,h6) { scroll-margin-top: 24px; }

/* Code-copy button appears over the block, as on GitHub. */
.reader-code { position: relative; margin-bottom: 16px; }
.reader-code > pre { margin-bottom: 0 !important; }
.reader-code-header { position: absolute; top: 8px; right: 8px; z-index: 1; opacity: 0; transition: opacity .15s; }
.reader-code-header span { display: none; }
.reader-code:hover .reader-code-header, .reader-code-header:focus-within { opacity: 1; }
.reader-code-header button { padding: 5px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--code-bg); color: var(--fg); font: 500 12px/1 var(--reader-font); cursor: pointer; }
.reader-table { max-width: 100%; overflow-x: auto; margin-bottom: 16px; }
.reader-table > table { margin-bottom: 0 !important; }
.markdown-body .d2h-file-wrapper { max-width: none; }

.artifact-review { margin-top: 3rem; padding-top: 1.5rem; border-top: 1px solid var(--border); color: var(--fg); font-family: var(--reader-font); }
.artifact-review :is(h2,h3) { color: var(--fg); font-weight: 600; }

[data-artifact-reader] #artifact-ui, [data-artifact-reader] #artifact-annotate-panel, [data-artifact-reader] #artifact-annotate-panel :is(button,textarea) { font-family: var(--reader-font); }

@media (max-width: 500px) { .reader-outline { left: 12px; right: 12px; width: auto; } }
@media (max-width: 767px) { .reader-layout { padding: 15px; } }
@media print {
  .reader-outline, .reader-outline-toggle, .reader-code-header, #artifact-ui { display: none !important; }
  .reader-layout { max-width: none; margin: 0 !important; padding: 0; }
  .markdown-body pre { white-space: pre-wrap; overflow-wrap: anywhere; overflow: visible; }
}
`;
