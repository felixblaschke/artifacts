/** Lazy localhost HTTP server: static artifact serving, index page, SSE live reload. */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, unwatchFile, watch, watchFile } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { basename, extname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { HOST } from './config.js';
import { annotationsPath, artifactDir, artifactKind, artifactPath, documentTitle, ensureArtifactDir, isSafeSlug, listArtifacts, readArtifact, readInputRecord, readInputSource, safeArtifactPath, sourcePath, writeAtomic, } from './utils.js';
const loadTemplates = () => import('./templates.js');
import { BAKED_RELOAD_SNIPPET } from './events.js';
import { injectBridge, renderShell } from './annotate.js';
import { renderRevisionComparison } from './review.js';
import { answerQuestion, artifactDecisions, artifactText, CLIP_MAX_BYTES, clipFor, composeFeedback, annotationState, validAnnotation, isStale, sourceLine, writeAnnotations, writeClip, } from './feedback.js';
let state = null;
const CLI = fileURLToPath(new URL('../artifacts.mjs', import.meta.url));
/**
 * Re-render an artifact whenever its recorded source file changes, so edits to the
 * original Markdown or HTML reach the browser without running `update`.
 * watchFile (polling) survives editors that save by replacing the file.
 */
function sourceWatcher() {
    const watched = new Map();
    const jobs = new Map();
    function rerender(slug) {
        const job = jobs.get(slug) ?? { busy: false, again: false };
        jobs.set(slug, job);
        if (job.busy) { job.again = true; return; }
        const source = readInputSource(slug);
        if (!source?.inputPath) return;
        job.busy = true; job.again = false;
        const args = [CLI, 'update', slug, source.inputPath, ...(source.reviewPath ? ['--review', source.reviewPath] : [])];
        const child = spawn(process.execPath, args, { cwd: process.cwd(), stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('close', (code) => {
            if (code) console.warn(`Artifact ${slug}: automatic update failed: ${stderr.trim()}`);
            else console.log(`Artifact ${slug} updated from ${source.inputPath}`);
            job.busy = false;
            if (job.again) rerender(slug);
        });
    }
    function sync(slug) {
        const path = readInputSource(slug)?.inputPath ?? null;
        const current = watched.get(slug);
        if (current?.path === path) return;
        if (current) unwatchFile(current.path, current.listener);
        watched.delete(slug);
        if (!path) return;
        const listener = (now, prev) => { if (now.mtimeMs && now.mtimeMs !== prev.mtimeMs) rerender(slug); };
        watchFile(path, { interval: 300 }, listener);
        watched.set(slug, { path, listener });
    }
    for (const { slug } of listArtifacts()) sync(slug);
    return {
        sync,
        close() { for (const { path, listener } of watched.values()) unwatchFile(path, listener); watched.clear(); },
    };
}
const projectId = () => createHash('sha256').update(process.cwd()).digest('hex');
const portFile = () => join(artifactDir(), '.server-port');
const origin = (port) => `http://${HOST}:${port}`;

/** Each artifact has its own origin, separate from the review panel. */
function contentLabel(slug) {
    return createHash('sha256').update(slug).digest('hex').slice(0, 16);
}

// Safari fallback: a shared hostname with each frame sandboxed to an opaque origin.
const SANDBOX_CSP = 'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads';

function rememberedPort() {
    try {
        const port = Number(readFileSync(portFile(), 'utf8'));
        return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 0;
    } catch {
        return 0;
    }
}

/** Resolve only a live artifacts server for this project, never a reused port blindly. */
export async function runningUrl() {
    const port = rememberedPort();
    if (!port) return null;
    try {
        const response = await fetch(`${origin(port)}/_artifacts/status`, {
            signal: AbortSignal.timeout(1000), redirect: 'error',
        });
        if (response.ok && (await response.json()).project === projectId()) return `${origin(port)}/`;
    } catch {}
    return null;
}

/** Start the foreground server; watch the on-disk files written by separate CLI invocations. */
export async function startServer() {
    if (await runningUrl()) throw new Error('Artifact server is already running. Use open or list.');
    const dir = ensureArtifactDir();
    const clients = new Set();
    const server = createServer((req, res) => {
        void handle(req, res, clients).catch((error) => {
            if (!res.headersSent) sendJson(res, 500, { error: error instanceof Error ? error.message : 'artifact request failed' });
            else res.end();
        });
    });
    const listen = (port) => new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, HOST, () => {
            server.removeListener('error', reject);
            resolve(server.address().port);
        });
    });
    const port = await listen(rememberedPort()).catch((error) => {
        if (error.code !== 'EADDRINUSE') throw error;
        return listen(0);
    });
    let watcher;
    const pending = new Map();
    const sources = sourceWatcher();
    const stop = () => {
        watcher?.close();
        sources.close();
        for (const timer of pending.values()) clearTimeout(timer);
        pending.clear();
        for (const res of clients) res.end();
        server.close();
        server.closeAllConnections();
        state = null;
    };
    try {
        watcher = watch(dir, (_event, file) => {
            const record = /^([a-z0-9-]+)\.input\.json$/i.exec(file ?? '');
            if (record) return sources.sync(record[1]);
            const match = /^([a-z0-9-]+)\.(html|annotations\.json)$/i.exec(file ?? '');
            if (!match) return;
            const [, slug, ext] = match;
            clearTimeout(pending.get(file));
            pending.set(file, setTimeout(() => {
                pending.delete(file);
                for (const res of clients) res.write(`event: ${ext === 'html' ? 'reload' : 'annotations'}\ndata: ${slug}\n\n`);
            }, 50));
        });
        watcher.on('error', (error) => console.warn(`Artifact live reload stopped: ${error.message}`));
        state = { port };
        writeAtomic(portFile(), String(port));
        return { url: `${origin(port)}/`, stop };
    } catch (error) {
        stop();
        throw error;
    }
}
// ─── Request handler ──────────────────────────────────────────────────────────
const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
};
const BODY_CAP = 1024 * 1024; // 1 MB
/** Serve the screenshot module with its dependency license; capture is optional. */
let screenshotLib;
function screenshotLibrary() {
    if (screenshotLib === undefined) {
        try {
            const module = new URL(import.meta.resolve('modern-screenshot'));
            const license = readFileSync(new URL('../LICENSE', module), 'utf8');
            screenshotLib = `/* ${license} */\n${readFileSync(module, 'utf8')}`;
        } catch {
            screenshotLib = null;
        }
    }
    return screenshotLib;
}

/** Accumulate a request body with a hard cap; destroys + 413 past it. Resolves null when capped. */
function readBody(req, res, cap = BODY_CAP) {
    return new Promise((resolve) => {
        let size = 0;
        const chunks = [];
        let capped = false;
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > cap) {
                capped = true;
                res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('413 — body too large');
                req.destroy();
                resolve(null);
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (!capped)
                resolve(Buffer.concat(chunks).toString('utf-8'));
        });
        req.on('error', () => {
            if (!capped)
                resolve(null);
        });
    });
}
function sendJson(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
}
function validAnnotations(list) {
    return Array.isArray(list) && list.length <= 1000 && list.every(validAnnotation)
        && new Set(list.map((a) => a.id)).size === list.length;
}

/** Save edits, preserving replies written by the CLI. Copying feedback never modifies this sidecar. */
async function handlePutAnnotations(req, res) {
    const raw = await readBody(req, res);
    if (raw === null) return;
    let body;
    try {
        body = JSON.parse(raw) ?? {};
    } catch {
        return sendJson(res, 400, { error: 'malformed JSON' });
    }
    const { slug, annotations, revision } = body;
    if (typeof slug !== 'string' || !isSafeSlug(slug)) return sendJson(res, 400, { error: 'invalid slug' });
    if (readArtifact(slug) === null) return sendJson(res, 404, { error: 'no such artifact' });
    if (!validAnnotations(annotations)) return sendJson(res, 400, { error: 'invalid annotations' });
    const current = annotationState(slug);
    if (revision !== current.revision) {
        return sendJson(res, 409, { error: 'Review changed in another tab. Copy your unsaved feedback before reloading.' });
    }
    const replies = new Map(current.annotations.map((a) => [a.id, a.reply]));
    writeAnnotations(slug, annotations.map((a) => ({ ...a, reply: replies.get(a.id) })));
    sendJson(res, 200, { ok: true, ...annotationState(slug) });
}

/** Format the tab's snapshot, even if a save conflicted. No session, upload, or archive. */
async function handlePostFeedback(req, res) {
    const raw = await readBody(req, res);
    if (raw === null) return;
    let body;
    try {
        body = JSON.parse(raw) ?? {};
    } catch {
        return sendJson(res, 400, { error: 'Malformed JSON.' });
    }
    const { slug, annotations } = body;
    if (typeof slug !== 'string' || !isSafeSlug(slug)) return sendJson(res, 400, { error: 'Invalid artifact slug.' });
    const html = readArtifact(slug);
    if (html === null) return sendJson(res, 404, { error: 'Artifact not found.' });
    if (!validAnnotations(annotations) || !annotations.length) return sendJson(res, 400, { error: 'Invalid or empty review.' });
    const text = artifactText(html);
    const decisions = artifactDecisions(html);
    const metadata = {
        slug,
        title: documentTitle(html) || slug,
        path: artifactKind(html) === 'markdown' ? sourcePath(slug) : artifactPath(slug),
        inputPath: readInputRecord(slug),
        version: createHash('sha256').update(html).digest('hex').slice(0, 12),
        url: `${origin(state.port)}/${slug}.html`,
    };
    const feedback = composeFeedback(metadata, annotations, annotations.map((a) => isStale(a, text, decisions)),
        annotations.map((a) => sourceLine(a, slug)), annotations.map((a) => clipFor(slug, a.id)));
    sendJson(res, 200, { feedback });
}

/** Save an explicit CLI reply to an existing comment without changing the document. */
async function handlePostAnswer(req, res) {
    const raw = await readBody(req, res);
    if (raw === null) return;
    try {
        const { slug, id, reply } = JSON.parse(raw) ?? {};
        if (typeof slug !== 'string' || !isSafeSlug(slug) || typeof id !== 'string' || typeof reply !== 'string') {
            throw new Error('slug, annotation ID, and reply are required');
        }
        answerQuestion(slug, id, reply);
        sendJson(res, 200, { ok: true });
    } catch (error) {
        sendJson(res, 400, { error: error.message });
    }
}
/** POST /api/clips stores the screenshot of a saved comment's anchor. */
async function handlePostClip(req, res) {
    // base64 grows the PNG by a third; leave room for the JSON around it.
    const raw = await readBody(req, res, Math.ceil((CLIP_MAX_BYTES * 4) / 3) + 4096);
    if (raw === null)
        return; // 413 already sent
    let body;
    try {
        body = JSON.parse(raw) ?? {};
    }
    catch {
        sendJson(res, 400, { error: 'malformed JSON' });
        return;
    }
    const data = typeof body.png === 'string' ? /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.png) : null;
    if (typeof body.slug !== 'string' || typeof body.id !== 'string' || !data) {
        sendJson(res, 400, { error: 'slug, id, and a PNG data URL are required' });
        return;
    }
    try {
        writeClip(body.slug, body.id, Buffer.from(data[1], 'base64'));
    }
    catch (e) {
        sendJson(res, 400, { error: e instanceof Error ? e.message : 'invalid clip' });
        return;
    }
    sendJson(res, 200, { ok: true });
}
/** POST /api/render — render comment markdown to HTML for the annotation UI. */
async function handleRender(req, res) {
    const raw = await readBody(req, res);
    if (raw === null)
        return; // 413 already sent
    let body;
    try {
        body = JSON.parse(raw) ?? {};
    }
    catch {
        sendJson(res, 400, { error: 'malformed JSON' });
        return;
    }
    if (typeof body.markdown !== 'string') {
        sendJson(res, 400, { error: 'markdown must be a string' });
        return;
    }
    const { renderCommentMarkdown } = await loadTemplates();
    sendJson(res, 200, { html: renderCommentMarkdown(body.markdown) });
}
async function handle(req, res, clients) {
    // DNS rebinding: a site that points its own name at 127.0.0.1 reaches this port with its name as Host.
    const port = req.socket.localPort ?? 0;
    const host = req.headers.host ?? '';
    const label = host.endsWith(`.localhost:${port}`) ? host.slice(0, -`.localhost:${port}`.length) : null;
    if (host !== `${HOST}:${port}` && host !== `localhost:${port}` && !(label && /^[0-9a-f]{16}$/.test(label))) {
        sendJson(res, 403, { error: 'forbidden host' });
        return;
    }
    const parsedUrl = new URL(req.url ?? '/', `http://${HOST}`);
    const url = parsedUrl.pathname;
    if (host !== `${HOST}:${port}`) {
        handleContent(req, res, parsedUrl, port, label);
        return;
    }
    if (req.method === 'GET' && url === '/_artifacts/status') {
        sendJson(res, 200, { project: projectId() });
        return;
    }
    if (url.startsWith('/api/') && req.method !== 'GET') {
        const origin = req.headers.origin;
        if ((origin && origin !== `http://${HOST}:${state?.port}`) ||
            !req.headers['content-type']?.startsWith('application/json')) {
            sendJson(res, 403, { error: 'same-origin JSON requests required' });
            return;
        }
    }
    if (req.method === 'GET' && (url === '/api/annotations' || url === '/api/revision')) {
        const slug = parsedUrl.searchParams.get('slug');
        if (!slug || !isSafeSlug(slug)) {
            sendJson(res, 400, { error: 'invalid slug' });
            return;
        }
        if (!readArtifact(slug)) {
            sendJson(res, 404, { error: 'no such artifact' });
            return;
        }
        if (url === '/api/annotations') {
            sendJson(res, 200, annotationState(slug));
            return;
        }
        const comparison = renderRevisionComparison(slug);
        res.writeHead(comparison ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(comparison ?? '<p>No previous revision yet. Update this artifact to compare revisions.</p>');
        return;
    }
    // Feedback endpoints (before the static-file fallthrough)
    if (url === '/api/render' && req.method === 'POST') {
        await handleRender(req, res);
        return;
    }
    if (url === '/api/annotations' && req.method === 'PUT') {
        await handlePutAnnotations(req, res);
        return;
    }
    if (url === '/api/feedback' && req.method === 'POST') {
        await handlePostFeedback(req, res);
        return;
    }
    if (url === '/api/answers' && req.method === 'POST') {
        await handlePostAnswer(req, res);
        return;
    }
    if (url === '/api/clips' && req.method === 'POST') {
        await handlePostClip(req, res);
        return;
    }
    // SSE endpoint
    if (url === '/events') {
        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
        });
        res.write(': connected\n\n');
        // Pages drop their stream while hidden; replay what changed meanwhile.
        const slug = parsedUrl.searchParams.get('slug');
        const since = Number(parsedUrl.searchParams.get('since'));
        if (slug && isSafeSlug(slug) && Number.isFinite(since) && since > 0) {
            const changed = (path) => {
                try {
                    return statSync(path).mtimeMs > since;
                }
                catch {
                    return false;
                }
            };
            if (changed(artifactPath(slug)))
                res.write(`event: reload\ndata: ${slug}\n\n`);
            if (changed(annotationsPath(slug)))
                res.write(`event: annotations\ndata: ${slug}\n\n`);
        }
        clients.add(res);
        res.on('close', () => clients.delete(res));
        return;
    }
    // Index page
    if (url === '/') {
        const { renderIndexPage } = await loadTemplates();
        const entries = listArtifacts();
        const html = renderIndexPage(entries);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
    }
    // Review page: the panel here, the artifact itself in a frame on its own origin.
    const slug = /^\/([a-z0-9-]+)\.html$/i.exec(url)?.[1];
    const html = slug && isSafeSlug(slug) ? readArtifact(slug) : null;
    if (req.method !== 'GET' || !slug || html == null) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 — artifact not found');
        return;
    }
    const review = annotationState(slug);
    const contentOrigin = `http://${contentLabel(slug)}.localhost:${port}`;
    res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': "frame-ancestors 'none'",
    });
    res.end(renderShell({
        slug,
        title: documentTitle(html) || slug,
        annotationsJson: JSON.stringify(review.annotations),
        revision: review.revision,
        contentUrl: `${contentOrigin}/c/${slug}.html`,
        contentOrigin,
        fallbackUrl: `http://localhost:${port}/c/${slug}.html`,
    }));
}
/**
 * The artifacts' origins: `<label>.localhost:<port>` for one artifact, or plain
 * `localhost:<port>` (label null) where every response is sandboxed. Only
 * documents under `/c/` and the screenshot library are served, never the API,
 * review state, server files, or (on an artifact's origin) another artifact's files.
 */
function handleContent(req, res, parsedUrl, port, label) {
    const url = parsedUrl.pathname;
    const notFound = () => {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 — artifact not found');
    };
    if (req.method !== 'GET')
        return notFound();
    // The review page checks that this browser resolves <label>.localhost.
    if (url === '/_artifacts/ping') {
        res.writeHead(204).end();
        return;
    }
    if (url === '/_artifacts/modern-screenshot.mjs') {
        const lib = screenshotLibrary();
        // Sandboxed (opaque-origin) documents import it cross-origin.
        res.writeHead(lib ? 200 : 404, {
            'Content-Type': 'text/javascript; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
        });
        res.end(lib ?? '');
        return;
    }
    if (!url.startsWith('/c/'))
        return notFound();
    let rel;
    try {
        rel = decodeURIComponent(url.slice(3));
    }
    catch {
        return notFound();
    }
    if (rel.split('/').some((seg) => seg.startsWith('.')) || /\.(annotations|previous|input)\.json$|\.clips\//.test(rel))
        return notFound();
    // Files named after another artifact (its page or source) stay off this one's origin.
    const owner = /^([^/.]+)\./.exec(rel)?.[1];
    if (label && owner && existsSync(artifactPath(owner)) && contentLabel(owner) !== label)
        return notFound();
    const safe = safeArtifactPath(rel);
    if (!safe || !existsSync(safe) || !statSync(safe).isFile())
        return notFound();
    const ext = extname(safe).toLowerCase();
    if (ext !== '.html') {
        res.writeHead(200, {
            'Content-Type': MIME[ext] ?? 'application/octet-stream',
            'X-Content-Type-Options': 'nosniff',
            ...(label ? {} : { 'Content-Security-Policy': 'sandbox' }),
        });
        res.end(readFileSync(safe));
        return;
    }
    // The review page reloads the frame itself, so the stored reload listener is dropped.
    const slug = basename(safe).replace(/\.html$/, '');
    const html = readFileSync(safe, 'utf-8').replace(BAKED_RELOAD_SNIPPET, '');
    res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': `frame-ancestors http://${HOST}:${port}${label ? '' : `; ${SANDBOX_CSP}`}`,
    });
    res.end(injectBridge(html, `http://${HOST}:${port}`));
}
