#!/usr/bin/env node
import { readFileSync, rmSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { renderReviewContent, savePreviousRevision } from './lib/review.js';
import { runningUrl, startServer } from './lib/server.js';
import {
    artifactExists, artifactKind, documentTitle, isSafeSlug, listArtifacts, openInBrowser,
    readArtifact, sourcePath, writeArtifact, writeInputRecord, writeSourceMirror,
} from './lib/utils.js';

const usage = `Usage (run from the project directory):
  node artifacts.mjs create <slug> <file|-> [--title <title>] [--kind markdown|html] [--review <json-file>]
  node artifacts.mjs update <slug> <file|-> [--title <title>] [--kind markdown|html] [--review <json-file>]
  node artifacts.mjs list [--json]
  node artifacts.mjs serve [<slug>] [--open]
  node artifacts.mjs open [<slug>] [--url]
  node artifacts.mjs answer <slug> <annotation-id> <file|->

  - reads UTF-8 from stdin. serve runs in the foreground on localhost (Ctrl+C to stop).
  open and answer use the running server for this project. Omitting the slug opens the index.`;

const renderOptions = { title: { type: 'string' }, kind: { type: 'string' }, review: { type: 'string' } };
const commandOptions = {
    create: renderOptions,
    update: renderOptions,
    list: { json: { type: 'boolean' } },
    serve: { open: { type: 'boolean' } },
    open: { url: { type: 'boolean' } },
    answer: {},
};

function checkSlug(slug) {
    if (!isSafeSlug(slug) || slug !== slug.toLowerCase() || slug.length > 80 || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(slug)) {
        throw new Error('Use a portable slug: 1–80 lowercase ASCII letters, digits, or hyphens; no reserved filenames.');
    }
}

function readInput(file) {
    return readFileSync(file === '-' ? 0 : file, 'utf8');
}

function fileKind(file) {
    switch (extname(file).toLowerCase()) {
        case '.html': case '.htm': return 'html';
        case '.md': case '.markdown': return 'markdown';
        default: return undefined;
    }
}

async function render(command, [slug, file], options) {
    checkSlug(slug);
    if (options.kind !== undefined && !['markdown', 'html'].includes(options.kind)) {
        throw new Error('--kind must be markdown or html.');
    }
    const old = readArtifact(slug);
    if (command === 'create' && old !== null) throw new Error(`Artifact ${slug} already exists. Use update.`);
    if (command === 'update' && old === null) throw new Error(`Artifact ${slug} does not exist. Use create.`);
    if (options.title !== undefined && !options.title.trim()) throw new Error('--title must not be empty.');
    const content = readInput(file);
    const kind = options.kind ?? fileKind(file) ?? (old === null ? 'markdown' : artifactKind(old));
    const title = options.title?.trim() ?? ((kind === 'html' && documentTitle(content)) || (old && documentTitle(old)) || slug);
    const review = options.review === undefined ? {} : JSON.parse(readInput(options.review));
    if (!review || typeof review !== 'object' || Array.isArray(review)) throw new Error('--review must contain a JSON object.');
    const { decisions = [], evidence = [] } = review;
    const { renderHtmlDocument, renderMarkdownDocument } = await import('./lib/templates.js');
    const html = kind === 'html'
        ? renderHtmlDocument(title, slug, content, options.title !== undefined)
        : renderMarkdownDocument(title, slug, content);
    const rendered = renderReviewContent(html, decisions, evidence);
    savePreviousRevision(slug);
    if (kind === 'markdown') writeSourceMirror(slug, content);
    else if (old !== null) rmSync(sourcePath(slug), { force: true });
    const path = writeArtifact(slug, rendered);
    writeInputRecord(slug, file === '-' ? null : resolve(file), options.review && options.review !== '-' ? resolve(options.review) : null);
    console.log(path);
    const base = await runningUrl();
    if (base) console.log(`${base}${slug}.html`);
}

async function main([command, ...args]) {
    if (!command || command === '--help' || command === '-h') return console.log(usage);
    if (!Object.hasOwn(commandOptions, command)) throw new Error(`Unknown command: ${command}. Run --help.`);
    const { values, positionals } = parseArgs({
        args, options: { ...commandOptions[command], help: { type: 'boolean', short: 'h' } }, allowPositionals: true,
    });
    if (values.help) return console.log(usage);
    const [slug, id, file] = positionals;
    switch (command) {
        case 'create': case 'update':
            if (positionals.length !== 2) throw new Error(`${command} requires a slug and an input file (or -).`);
            return render(command, positionals, values);
        case 'list': {
            if (positionals.length) throw new Error('list does not take positional arguments.');
            const base = await runningUrl();
            const entries = listArtifacts().map((entry) => ({ ...entry, ...(base ? { url: `${base}${entry.slug}.html` } : {}) }));
            if (values.json) return console.log(JSON.stringify(entries, null, 2));
            if (!entries.length) return console.log('No artifacts in this project.');
            for (const { slug, title, kind, absPath, url } of entries) console.log(`${slug} [${kind}] ${title}\n  ${absPath}${url ? `\n  ${url}` : ''}`);
            return;
        }
        case 'serve': case 'open': {
            if (positionals.length > 1) throw new Error(`${command} takes at most one slug.`);
            if (slug !== undefined) {
                checkSlug(slug);
                if (!artifactExists(slug)) throw new Error(`No artifact named ${slug}.`);
            }
            const target = slug === undefined ? '' : `${slug}.html`;
            if (command === 'serve') {
                const { url, stop } = await startServer();
                process.once('SIGINT', stop);
                process.once('SIGTERM', stop);
                console.log(url + target);
                if (values.open) openInBrowser(url + target);
            } else {
                const base = await runningUrl();
                if (!base) throw new Error('No server for this project. Start serve in a separate terminal, or use serve <slug> --open.');
                console.log(base + target);
                if (!values.url) openInBrowser(base + target);
            }
            return;
        }
        case 'answer': {
            if (positionals.length !== 3) throw new Error('answer requires a slug, annotation ID, and input file (or -).');
            checkSlug(slug);
            const base = await runningUrl();
            if (!base) throw new Error('No server for this project. Start serve before replying.');
            const reply = readInput(file);
            if (!reply.trim() || reply.length > 20000) throw new Error('Answer must contain 1 to 20000 characters.');
            const response = await fetch(`${base}api/answers`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug, id, reply }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error);
            console.log('Reply saved.');
        }
    }
}

try {
    await main(process.argv.slice(2));
} catch (error) {
    console.error(`artifacts: ${error.message}`);
    process.exitCode = 1;
}
