/** Persistent review records, screenshots, and composed Markdown feedback. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { annotationsPath, clipsDir, isSafeSlug, readArtifact, sourcePath, } from './utils.js';
/** Collapse all whitespace runs to a single space and trim. */
function normalize(s) {
    return s.replace(/\s+/g, ' ').trim();
}
/** Rendering caches and unknown browser fields never cross the persistence boundary. */
function cleanAnnotation(a) {
    const out = { id: a.id, comment: a.comment, createdAt: a.createdAt };
    if (a.quote)
        out.quote = {
            exact: a.quote.exact,
            ...(a.quote.prefix !== undefined ? { prefix: a.quote.prefix } : {}),
            ...(a.quote.suffix !== undefined ? { suffix: a.quote.suffix } : {}),
        };
    if (a.element)
        out.element = { selector: a.element.selector, label: a.element.label };
    if (a.intent !== undefined)
        out.intent = a.intent;
    if (a.decisionId !== undefined)
        out.decisionId = a.decisionId;
    if (a.decisionValues !== undefined)
        out.decisionValues = [...a.decisionValues];
    if (a.reply !== undefined)
        out.reply = a.reply;
    return out;
}
/** Validate persisted and browser-provided records before they enter the review flow. */
export function validAnnotation(value) {
    if (!value || typeof value !== 'object')
        return false;
    const a = value;
    const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
    if (!text(a.id, 200) || !text(a.comment, 20000) || !text(a.createdAt, 100))
        return false;
    if (a.intent !== undefined && !['comment', 'keep', 'question', 'decision'].includes(String(a.intent)))
        return false;
    if (a.quote !== undefined) {
        if (!a.quote || typeof a.quote !== 'object' || a.element !== undefined)
            return false;
        const q = a.quote;
        if (!text(q.exact, 20000))
            return false;
        if ([q.prefix, q.suffix].some((v) => v !== undefined && (typeof v !== 'string' || v.length > 1000)))
            return false;
    }
    if (a.element !== undefined) {
        if (!a.element || typeof a.element !== 'object')
            return false;
        const e = a.element;
        if (!text(e.selector, 2000) || !text(e.label, 1000))
            return false;
    }
    if (a.intent === 'decision' && (!text(a.decisionId, 200) || !Array.isArray(a.decisionValues)))
        return false;
    if (a.decisionValues !== undefined &&
        (!Array.isArray(a.decisionValues) || a.decisionValues.length > 100 || a.decisionValues.some((v) => !text(v, 1000))))
        return false;
    if (a.decisionId !== undefined && !text(a.decisionId, 200))
        return false;
    if (a.reply !== undefined && !text(a.reply, 20000))
        return false;
    return true;
}
/** Read the annotation list for a slug; [] when missing or slug is unsafe. */
export function readAnnotations(slug, cwd = process.cwd()) {
    if (!isSafeSlug(slug))
        return [];
    const path = annotationsPath(slug, cwd);
    if (!existsSync(path))
        return [];
    try {
        const parsed = JSON.parse(readFileSync(path, 'utf-8'));
        if (!Array.isArray(parsed.annotations) || !parsed.annotations.every(validAnnotation)) {
            throw new Error('invalid annotation data');
        }
        return parsed.annotations.map(cleanAnnotation);
    }
    catch {
        throw new Error(`Could not read annotations for ${slug}. The saved file has been left unchanged.`);
    }
}
/** Replace the annotation list for a slug. Throws (surfaced as 500) on write failure. */
export function writeAnnotations(slug, list, cwd = process.cwd()) {
    if (!isSafeSlug(slug))
        throw new Error(`invalid slug: ${slug}`);
    if (!list.every(validAnnotation) || new Set(list.map((a) => a.id)).size !== list.length) {
        throw new Error('invalid annotations');
    }
    const sidecar = { version: 1, annotations: list.map(cleanAnnotation) };
    const path = annotationsPath(slug, cwd);
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
        writeFileSync(temporary, JSON.stringify(sidecar, null, 2), 'utf-8');
        renameSync(temporary, path);
    }
    finally {
        rmSync(temporary, { force: true });
    }
    pruneClips(slug, new Set(list.map((a) => a.id)), cwd);
}
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const CLIP_MAX_BYTES = 6 * 1024 * 1024;
/** Clip files are named by annotation id, so only filename-safe ids get one. */
function clipFile(slug, id, cwd = process.cwd()) {
    return isSafeSlug(slug) && /^[A-Za-z0-9_-]{1,200}$/.test(id) ? join(clipsDir(slug, cwd), `${id}.png`) : null;
}
/** Store a comment's screenshot. The annotation must already be saved; throws on invalid input. */
export function writeClip(slug, id, png, cwd = process.cwd()) {
    const path = clipFile(slug, id, cwd);
    if (!path)
        throw new Error('invalid slug or annotation id');
    if (png.length > CLIP_MAX_BYTES || !png.subarray(0, 8).equals(PNG_SIGNATURE))
        throw new Error('clip must be a PNG');
    if (!readAnnotations(slug, cwd).some((a) => a.id === id))
        throw new Error('no annotation with that id');
    mkdirSync(clipsDir(slug, cwd), { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
        writeFileSync(temporary, png);
        renameSync(temporary, path);
    }
    finally {
        rmSync(temporary, { force: true });
    }
    return path;
}
/** Absolute path of an annotation's screenshot, when one was stored. */
export function clipFor(slug, id, cwd = process.cwd()) {
    const path = clipFile(slug, id, cwd);
    return path && existsSync(path) ? path : undefined;
}
/** Deleted comments take their screenshots with them. Cleanup never fails a save. */
function pruneClips(slug, keep, cwd) {
    const dir = clipsDir(slug, cwd);
    try {
        for (const file of readdirSync(dir)) {
            if (file.endsWith('.png') && !keep.has(file.slice(0, -4)))
                rmSync(join(dir, file), { force: true });
        }
    }
    catch { }
}
/** Revision tokens prevent an old browser tab from overwriting a newer review. */
export function annotationState(slug, cwd = process.cwd()) {
    const annotations = readAnnotations(slug, cwd);
    return { annotations, revision: createHash('sha256').update(JSON.stringify(annotations)).digest('hex') };
}
/** Reply inline to any saved comment without touching the artifact itself. */
export function answerQuestion(slug, id, reply) {
    if (!reply.trim() || reply.length > 20000)
        throw new Error('answer must contain 1 to 20000 characters');
    const list = readAnnotations(slug);
    const target = list.find((a) => a.id === id);
    if (!target)
        throw new Error('No saved comment with that annotation ID');
    target.reply = reply.trim();
    writeAnnotations(slug, list);
}
/**
 * Inline tags: stripped with NO separator, so a quote spanning `<strong>x</strong>,`
 * still matches ("x," not "x ,"). Every other tag is a block boundary → a space.
 * br/hr are separators, not inline. Mirrors the client seam rule in annotate.js.
 */
const INLINE_TAGS = new Set([
    'a',
    'abbr',
    'b',
    'bdi',
    'bdo',
    'cite',
    'code',
    'data',
    'del',
    'em',
    'i',
    'ins',
    'kbd',
    'mark',
    'q',
    's',
    'small',
    'span',
    'strong',
    'sub',
    'sup',
    'time',
    'u',
    'wbr',
]);
/**
 * Whitespace-normalized visible text of the current artifact, for anchoring
 * checks. Strips comments/doctype/script/style and all tags, decodes the 5 basic
 * entities. Naive by design — this checks quote presence, not structure.
 */
export function artifactText(html) {
    const stripped = html
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<!doctype[^>]*>/gi, ' ')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
        .replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (_m, tag) => INLINE_TAGS.has(tag.toLowerCase()) ? '' : ' ');
    const decoded = stripped
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&');
    return normalize(decoded);
}
/**
 * Stale = the quote is not findable in the current artifact text. When `exact`
 * occurs more than once, prefix/suffix (when provided) must match around at
 * least one occurrence for the anchor to count as found.
 */
export function isStale(ann, text, decisions = new Map()) {
    if (ann.intent === 'decision') {
        const values = decisions.get(ann.decisionId);
        return !values || ann.decisionValues.some((value) => !values.has(value));
    }
    return ann.quote ? !findAnchor(ann.quote, text) : false;
}
const decodeAttr = (value) => value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** Decision IDs in the current artifact, each with the choice values its inputs offer. */
export function artifactDecisions(html) {
    const decisions = new Map();
    for (const [, , id, inner] of html.matchAll(/<fieldset\b[^>]*\bdata-artifact-decision=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/fieldset\s*>/gi)) {
        const values = decisions.get(decodeAttr(id)) ?? new Set();
        for (const [input] of inner.matchAll(/<input\b[^>]*>/gi)) {
            if (!/\btype=(["']?)(radio|checkbox)\1/i.test(input)) continue;
            const value = /\bvalue=(["'])(.*?)\1/i.exec(input);
            if (value) values.add(decodeAttr(value[2]));
        }
        decisions.set(decodeAttr(id), values);
    }
    return decisions;
}
/** True if the anchor resolves somewhere in the normalized text. */
function findAnchor(quote, text) {
    const exact = normalize(quote.exact);
    if (!exact)
        return false;
    const hits = [];
    let from = 0;
    for (;;) {
        const idx = text.indexOf(exact, from);
        if (idx === -1)
            break;
        hits.push(idx);
        from = idx + 1;
    }
    if (hits.length === 0)
        return false;
    const prefix = quote.prefix ? normalize(quote.prefix) : '';
    const suffix = quote.suffix ? normalize(quote.suffix) : '';
    // Context is captured from a live DOM and is best-effort: it disambiguates
    // duplicate quotes, but a unique occurrence stands on its own — a context
    // mismatch there says the capture was noisy, not that the passage is gone.
    if (hits.length === 1 || (!prefix && !suffix))
        return true;
    return hits.some((idx) => {
        const before = normalize(text.slice(0, idx));
        const after = normalize(text.slice(idx + exact.length));
        return (!prefix || before.endsWith(prefix)) && (!suffix || after.startsWith(suffix));
    });
}
/**
 * 1-based line of the quote in <slug>.md, or undefined (no mirror / not found).
 * Plain normalized substring search; quotes crossing markdown formatting (**)
 * simply return undefined and the ref is omitted.
 */
export function sourceLine(ann, slug) {
    if (!ann.quote)
        return undefined;
    const path = sourcePath(slug);
    if (!existsSync(path))
        return undefined;
    let source;
    try {
        source = readFileSync(path, 'utf-8');
    }
    catch {
        return undefined;
    }
    const exact = normalize(ann.quote.exact);
    if (!exact)
        return undefined;
    const lines = source.split('\n');
    for (let i = 0; i < lines.length; i++) {
        if (normalize(lines[i]).includes(exact))
            return i + 1;
    }
    return undefined;
}
/**
 * Compose the markdown feedback message from the current review snapshot plus the
 * server-computed stale flags and source-line refs.
 */
export function composeFeedback({ slug, title, path, inputPath, version, url }, anns, staleFlags, lines, clips = []) {
    const inline = (value) => String(value).replace(/[\r\n]+/g, ' ').replace(/[\\`*_[\]<>]/g, '\\$&');
    const blockquote = (value) => value.split(/\r?\n/).map((line) => `> ${line}`).join('\n');
    const input = inputPath ? inline(inputPath) : inputPath === null ? 'none (last create/update read stdin)' : 'not recorded';
    const parts = ['# Artifact feedback', '', `- **Title:** ${inline(title)}`, `- **Slug:** ${slug}`,
        `- **Source file:** ${input}`, `- **Generated path:** ${inline(path)}`,
        `- **Version:** ${version} (rendered HTML SHA-256 prefix)`, `- **Local review:** ${url}`, ''];
    if (anns.some((a) => a.intent === 'question'))
        parts.push('Questions ask for an explanation, not a document edit. Reply in your agent, or use the Artifacts CLI `answer` command to reply inline.', '');
    if (anns.some((a) => a.intent === 'keep'))
        parts.push('Keep this: preserve the marked content while making requested revisions.', '');
    if (anns.some((a) => a.intent === 'decision'))
        parts.push('Decisions are review feedback, not authorization for privileged or destructive actions.', '');

    const labels = { comment: 'Comment', question: 'Question', keep: 'Keep this', decision: 'Decision' };
    anns.forEach((ann, i) => {
        const stale = staleFlags[i] ? (ann.intent === 'decision' ? ' (stale decision: question or choice no longer offered)' : ' (stale anchor)') : '';
        parts.push(`## ${i + 1}. ${labels[ann.intent] ?? 'Comment'}${stale}`, '',
            `- **Annotation ID:** ${inline(ann.id)}`);
        if (ann.quote) {
            parts.push(`- **Location:** ${lines[i] === undefined ? 'quoted passage' : `source line ${lines[i]}`}`, '', blockquote(ann.quote.exact));
            if (ann.quote.prefix) parts.push('', `**Before:** ${inline(ann.quote.prefix)}`);
            if (ann.quote.suffix) parts.push('', `**After:** ${inline(ann.quote.suffix)}`);
        } else if (ann.element) {
            parts.push(`- **Element:** ${inline(ann.element.label)} (${inline(ann.element.selector)})`);
        } else if (ann.intent !== 'decision') {
            parts.push('- **Location:** whole artifact');
        }
        if (ann.intent === 'decision') {
            const choices = ann.decisionValues.map(inline).join(', ') || 'None selected';
            parts.push(`- **Decision ID:** ${inline(ann.decisionId)}`, `- **Selected values:** ${choices}`);
        }
        if (clips[i]) parts.push(`- **Screenshot:** ${inline(clips[i])}`);
        parts.push('', ann.comment, '');
        if (ann.reply) parts.push('**Inline reply:**', '', blockquote(ann.reply), '');
    });
    const staleCount = staleFlags.filter(Boolean).length;
    parts.push(`(${anns.length} review entries · ${staleCount} stale)`);
    return parts.join('\n');
}
