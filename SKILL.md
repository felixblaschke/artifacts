---
name: artifacts
description: Create, update, list, and open Markdown or complete HTML artifacts with a local browser review. Use when someone needs to read a deliverable in their browser, leave comments on passages or visuals, or record decisions and copy the review back into any agent.
---

# Artifacts

Render a document to a localhost browser review instead of pasting the whole deliverable into chat. This skill uses Node.js, npm, and a modern browser. It does not need Pi, MCP, a chat API, or global configuration.

## Default agent workflow

When asked to present a deliverable for review, do this without asking:

1. With `SKILL_DIR` set to this file's directory: if `$SKILL_DIR/node_modules` is missing, run `npm ci --omit=dev` in `$SKILL_DIR`.
2. From the project root, `create` a new slug from the editable file, or `update` the existing slug (check `list --json`) for a revision.
3. Run `open <slug> --url`. If it reports no server, start `serve <slug>` in the background (detached, output to a log) and read the URL from its first output line.
4. Open that URL in the browser (`open <slug>` once the server runs), print the link in the chat, and finish your turn. Do not wait for feedback; the reviewer pastes it back later.

## Setup and commands

Use Node.js 20.6 or newer (prefer a supported LTS). Resolve `SKILL_DIR` to the absolute directory containing this file. Run `npm ci --omit=dev` **in the skill directory** once to install its locked dependencies. Then run each CLI command **from the project's root directory**:

```sh
node "$SKILL_DIR/artifacts.mjs" create rollout-plan ./rollout.md --title "Rollout plan"
node "$SKILL_DIR/artifacts.mjs" serve rollout-plan --open
```

`serve` runs in the foreground on `127.0.0.1`. Run it in a separate terminal or via the caller's supported long-running process mechanism. It prints a URL; share it with the local reviewer. Ctrl+C stops it. While it is running:

```sh
node "$SKILL_DIR/artifacts.mjs" open rollout-plan
node "$SKILL_DIR/artifacts.mjs" open rollout-plan --url
node "$SKILL_DIR/artifacts.mjs" list --json
node "$SKILL_DIR/artifacts.mjs" update rollout-plan ./rollout-v2.md
node "$SKILL_DIR/artifacts.mjs" create dashboard ./dashboard.html
```

- `create` refuses to overwrite an existing slug; `update` requires it. Reuse the slug on revisions so the review survives. Slugs use lowercase ASCII letters, digits, and hyphens.
- `open` and `serve` without a slug use the browser index. `open --url` prints the local URL without trying to launch a browser. `list` also works offline.
- Commands accept UTF-8 input files or `-` for stdin. Use `--kind html` for HTML on stdin; `.html`/`.htm` and `.md`/`.markdown` are inferred for files. Otherwise `update` keeps the previous format and `create` defaults to Markdown.
- Complete HTML retains its own styling, scripts, and markup, with review metadata added. Keep the original as the editable input; don't feed the generated HTML back into `update`. Place local CSS, scripts, and images referenced by relative URLs under `.artifacts/` (or embed them). Markdown has a reader theme, syntax highlighting, rendered diff blocks, and supported Mermaid diagrams.
- `create`/`update` from a file record its absolute path in `.artifacts/<slug>.input.json`; the copied feedback lists it as **Source file**, separate from the **Generated path**. After stdin input it says none, and an older path is not kept.
- While `serve` runs, it watches each recorded source file. Saving the Markdown or HTML source re-renders the artifact (with the same `--review` file) and reloads the browser, so editing the source file is enough; no `update` call is needed. Artifacts created from stdin are not watched.
- Output, Markdown source mirrors, annotations, screenshot clips, and the previous revision live under the project-local `.artifacts/`. These files may contain private feedback; exclude them from source control if appropriate. CLI updates reload the artifact in the browser without resetting the review panel or its unsaved text.

## Review and handoff

1. Open **Review**. Select a passage, use **Pin a visual**, or leave the location as **Whole document**. Write Markdown as a Comment, Question, or Keep-this note. **Add to review** saves it; review entries can be edited or deleted (decision entries change only via their choices). **View changes** compares the current artifact with the last revision.
2. Select any decision options on the page. Single selections use radios and multiple selections use checkboxes. They are saved as review entries. Keep-this notes and decisions are feedback, not authorization for privileged actions.
3. Click **Copy feedback**. It includes the text still in the composer and opens a dialog with the exact Markdown: title, slug, source file, generated path and version, quoted passages or visual anchors, comments, and choices. It reports success only after the browser writes the clipboard. If access is blocked, copy the selected text manually from the dialog. **Copy again** retries without preparing a new snapshot.
4. Paste the result into **any** agent or chat yourself. The skill does not send anything to an agent, and copying does not mark comments as sent or remove them. If you receive the pasted review as an agent, edit the listed source file, check the version, verify stale anchors and stale decisions, and update the same slug when requested. Answer questions without rewriting the document unless a change was also requested.

To add an inline answer when the local review is open, use the annotation ID in the copied text. This updates the review, not the document:

```sh
node "$SKILL_DIR/artifacts.mjs" answer rollout-plan <annotation-id> ./answer.md
```

There is no share button. If the user wants to share an artifact, offer to copy `.artifacts/<slug>.html` (a self-contained page) to a folder they choose, for example `~/Downloads/`, and do it only after they agree. Serve only content you trust: HTML can run scripts and may load remote resources even though the review server is local.

## Decision and evidence controls

Pass `--review review.json` on `create` and on each `update` that should still show the controls. Keep decision IDs and option values stable to restore saved selections. The free-text review composer is always available, regardless of this file.

```json
{
  "decisions": [
    {
      "id": "layout",
      "question": "Which layout should we use?",
      "options": [{"value": "grid", "label": "Grid"}, {"value": "list", "label": "List"}]
    },
    {
      "id": "sections",
      "question": "Which sections should we keep?",
      "multiple": true,
      "options": [{"value": "summary", "label": "Summary"}, {"value": "examples", "label": "Examples"}]
    }
  ],
  "evidence": [{"id": "source", "title": "Design brief", "source": "brief.md:12", "quote": "Prioritize readability."}]
}
```

## Validation and provenance

Run `npm test` in the skill directory to exercise the CLI and review API in a temporary project. For the browser tests, install dev dependencies with `npm ci --include=dev` there, then run `npm run test:browser` with Playwright's Chromium installed (`npx playwright install chromium`), or set `ARTIFACTS_CHROME_CHANNEL=chrome` to use an existing Chrome installation.

Adapted from `@nicknisi/pi-artifacts` 1.8.2 (Nick Nisi, MIT). See [LICENSE](LICENSE). npm dependencies retain their own licenses.
