# Artifacts

An agent skill that lets AI agents show their work as a page in your browser, where you can comment on it and hand the review back to any agent.

## Why

Long plans, reports and designs are hard to review in a chat window. You scroll, lose your place, and end up retyping quotes to say what you mean. This skill renders the document as a clean local web page instead. You mark passages, write comments, pick options, and copy everything back to the agent in one go. It works with any agent, because the only connection is your clipboard.

## Install

```bash
npx skills add felixblaschke/artifacts
```

The skill runs on Node.js. Agents install its dependencies on first use.

Artifacts and your review comments are stored in a `.artifacts/` folder in each project. We recommend adding `.artifacts/` to your global Git ignore file so it stays out of every repository.

## How it works

The agent writes a Markdown or HTML file and the skill turns it into a page on `localhost`. From there, the review has three parts:

- **Read:** Markdown looks like a GitHub README, follows your system's light or dark mode, and has a collapsible outline. When the agent edits the source file, the page reloads on its own.
- **Comment:** Select a passage or pin an image, table or diagram, then add a comment, a question or a "keep this" note. Documents can also offer choices, such as "Grid or list?", that you answer with a click.
- **Hand back:** **Copy feedback** copies one Markdown summary with every quote, comment and choice. Paste it into any agent or chat. Nothing is sent automatically.

## What you can ask for

The skill has two modes, Markdown and HTML. Together they cover almost anything an agent can build as a single page:

- **Markdown** for documents: plans, reports, concepts, reviews and summaries. Code blocks get syntax highlighting, ```` ```diff ```` blocks show as diffs, and ```` ```mermaid ```` blocks render as diagrams.
- **HTML** for everything else. The page is shown as written, with its own layout, styles and scripts. Ask for UI prototypes, interactive visualizations, dashboards, charts, slide decks or design comparisons.

In both modes the skill provides the base: a local server, live reload, comments, decisions and the hand-back. The agent only writes the content, and you review a mockup the same way you review a text.

## Example

You ask an agent for a rollout plan. Instead of a wall of text in the chat, you get a link:

```text
http://127.0.0.1:64415/rollout-plan.html
```

You read the plan, select "Phase 2 starts on Monday" and comment "Too early, we need the migration first." You choose "Grid" for the layout question and click **Copy feedback**. The pasted feedback looks like this:

```markdown
# Artifact feedback

- **Title:** Rollout plan
- **Slug:** rollout-plan
- **Source file:** /Users/you/project/rollout.md

## 1. Comment

- **Location:** source line 12

> Phase 2 starts on Monday

Too early, we need the migration first.

## 2. Decision

- **Decision ID:** layout
- **Selected values:** grid
```

The real output has a few more lines, such as the version and an ID for each entry, so the agent can tell exactly what you looked at.

The agent edits `rollout.md`, the page updates, and you review the next version in the same place. Your earlier comments stay attached to it.

## Sharing

There is no share button. To share an artifact, ask the agent to copy the finished page, `.artifacts/<slug>.html`, to a folder such as `~/Downloads`. The file works on its own in any browser.

## Credits

Based on [`@nicknisi/pi-artifacts`](https://www.npmjs.com/package/@nicknisi/pi-artifacts) by Nick Nisi, a review extension for the Pi coding agent. This skill turns it into a standalone tool for any agent. MIT licensed, see [LICENSE](LICENSE).
