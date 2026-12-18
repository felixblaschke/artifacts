/** Pure helpers: slugify, artifact file I/O, browser open. */
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { ARTIFACT_DIR } from './config.js';
/** Absolute path to the artifacts dir for the current project. */
export function artifactDir() {
    return join(process.cwd(), ARTIFACT_DIR);
}
/** Ensure the artifacts dir exists, return its absolute path. */
export function ensureArtifactDir() {
    const dir = artifactDir();
    mkdirSync(dir, { recursive: true });
    return dir;
}
/** Kebab-case slug from a title. Lowercase, alnum + hyphens, trimmed. */
export function slugify(title) {
    return (title
        .toLowerCase()
        .trim()
        .replace(/['"`]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || 'artifact');
}
/** Reject path traversal; a slug must be a bare filename (no separators, no dots-prefix). */
export function isSafeSlug(slug) {
    if (!slug)
        return false;
    if (slug.includes('/') || slug.includes('\\') || slug.includes('..'))
        return false;
    if (!/^[a-z0-9-]+$/i.test(slug))
        return false;
    return true;
}
/** Absolute path to a single artifact file. */
export function artifactPath(slug) {
    return join(artifactDir(), `${slug}.html`);
}
/** Write artifact HTML to <slug>.html, creating the dir lazily. */
export function writeArtifact(slug, html) {
    ensureArtifactDir();
    const path = artifactPath(slug);
    writeAtomic(path, html);
    return path;
}
/** Absolute path to a slug's annotations sidecar (<slug>.annotations.json). */
export function annotationsPath(slug, cwd = process.cwd()) {
    return join(cwd, ARTIFACT_DIR, `${slug}.annotations.json`);
}
/** Absolute path to a slug's comment screenshots (<slug>.clips/<annotation id>.png). */
export function clipsDir(slug, cwd = process.cwd()) {
    return join(cwd, ARTIFACT_DIR, `${slug}.clips`);
}
/** Absolute path to a slug's raw markdown source mirror (<slug>.md). */
export function sourcePath(slug) {
    return join(artifactDir(), `${slug}.md`);
}
/** Absolute path to a slug's input record (<slug>.input.json): the editable file it was rendered from. */
export function inputRecordPath(slug) {
    return join(artifactDir(), `${slug}.input.json`);
}
/** Record the absolute editable input path (null for stdin) and the review file used with it. */
export function writeInputRecord(slug, inputPath, reviewPath = null) {
    ensureArtifactDir();
    writeAtomic(inputRecordPath(slug), JSON.stringify({ inputPath, reviewPath }));
}
/** The full input record ({ inputPath, reviewPath }), or null when unrecorded or unreadable. */
export function readInputSource(slug) {
    try {
        const { inputPath = null, reviewPath = null } = JSON.parse(readFileSync(inputRecordPath(slug), 'utf-8'));
        return { inputPath: typeof inputPath === 'string' ? inputPath : null, reviewPath: typeof reviewPath === 'string' ? reviewPath : null };
    }
    catch {
        return null;
    }
}
/** The recorded input path: a string, null for stdin, or undefined when unrecorded or unreadable. */
export function readInputRecord(slug) {
    try {
        const { inputPath } = JSON.parse(readFileSync(inputRecordPath(slug), 'utf-8'));
        return typeof inputPath === 'string' || inputPath === null ? inputPath : undefined;
    }
    catch {
        return undefined;
    }
}
/** Write the raw markdown source mirror for a slug, creating the dir lazily. */
export function writeSourceMirror(slug, content) {
    ensureArtifactDir();
    const path = sourcePath(slug);
    writeAtomic(path, content);
    return path;
}
/** Publish a complete file to other processes and the live-reload watcher. */
export function writeAtomic(path, content) {
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
        writeFileSync(temporary, content, { encoding: 'utf8', flag: 'wx' });
        renameSync(temporary, path);
    } finally {
        rmSync(temporary, { force: true });
    }
}
/** Read an artifact file, or null if missing. */
export function readArtifact(slug) {
    const path = artifactPath(slug);
    if (!existsSync(path))
        return null;
    return readFileSync(path, 'utf-8');
}
/** Does the artifact file exist? */
export function artifactExists(slug) {
    return existsSync(artifactPath(slug));
}
/** List artifacts newest-first: slug + title (from <title>) + kind + mtime. */
export function listArtifacts() {
    const dir = artifactDir();
    if (!existsSync(dir))
        return [];
    const entries = [];
    for (const file of readdirSync(dir)) {
        if (!file.endsWith('.html') || !isSafeSlug(file.slice(0, -5)))
            continue;
        const absPath = join(dir, file);
        const content = readFileSync(absPath, 'utf-8');
        const slug = file.replace(/\.html$/, '');
        entries.push({
            slug,
            title: documentTitle(content) || slug,
            kind: artifactKind(content),
            mtime: extractMtime(content) ?? statSync(absPath).mtimeMs,
            absPath,
        });
    }
    return entries.sort((a, b) => b.mtime - a.mtime);
}
/** The kind recorded in a stored artifact's HTML. */
export function artifactKind(html) {
    const kindRaw = html.match(/<meta name="artifact-kind" content="(.*?)"/)?.[1];
    // Meta present → trust it. Absent (pre-fix full-doc html or external file) →
    // infer from the shell marker: buildShell always emits <style data-base>, so
    // its presence means a rendered markdown/fragment artifact; absence means a
    // full-doc html or a foreign file → call it html.
    if (kindRaw === 'html' || kindRaw === 'markdown')
        return kindRaw;
    return html.includes('<style data-base') ? 'markdown' : 'html';
}
/** The <title> text of a stored artifact, with the entities the renderer writes decoded. */
export function documentTitle(html) {
    const raw = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] ?? '';
    return raw
        .replace(/<[^>]*>/g, '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&')
        .trim();
}
/** Parse the generated-at timestamp embedded by the shell template. */
function extractMtime(html) {
    const m = html.match(/<meta name="artifact-generated" content="(\d+)"/);
    return m ? parseInt(m[1], 10) : null;
}
/** Normalize a request path and confirm it resolves inside the artifacts dir. Returns null if unsafe. */
export function safeArtifactPath(reqPath) {
    const dir = artifactDir();
    const target = normalize(join(dir, reqPath));
    if (!target.startsWith(dir + sep) && target !== dir)
        return null;
    try {
        const real = realpathSync(target);
        const root = realpathSync(dir);
        return real === target || real === join(root, target.slice(dir.length + 1)) ? real : null;
    } catch {
        return null;
    }
}
/**
 * Open a URL in the default browser.
 * On darwin: `open`; on win32: `rundll32 url.dll,FileProtocolHandler` (avoids `start` which
 * is a cmd.exe built-in and cannot be spawned directly); on linux: `xdg-open`.
 */
export function openInBrowser(url) {
    const [cmd, args] = process.platform === 'darwin'
        ? ['open', [url]]
        : process.platform === 'win32'
            ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
            : ['xdg-open', [url]];
    spawn(cmd, args, { detached: true, stdio: 'ignore' })
        .on('error', (err) => console.warn(`openInBrowser: ${cmd} failed: ${err.message}`))
        .unref();
}
