import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { api, project } from './project.mjs';

const draft = '# Plan\n\nBefore the quoted passage after.\n\n<svg data-artifact-anchor="Preview diagram" width="120" height="42"><rect width="100" height="32" fill="blue" /></svg>\n';
const review = {
    decisions: [
        { id: 'layout', question: 'Choose a layout', options: [{ value: 'grid', label: 'Grid' }, { value: 'list', label: 'List' }] },
        { id: 'sections', question: 'Choose sections', multiple: true, options: [{ value: 'intro', label: 'Intro' }, { value: 'examples', label: 'Examples' }] },
    ],
    evidence: [{ id: 'source', title: 'Source excerpt', quote: 'Evidence passage' }],
};

async function setup(t) {
    const p = project(t);
    writeFileSync(join(p.cwd, 'review.json'), JSON.stringify(review));
    p.ok(['create', 'plan', '-', '--title', 'Browser plan', '--review', 'review.json'], draft);
    const { base } = await p.serve();
    const channel = process.env.ARTIFACTS_CHROME_CHANNEL;
    const browser = await chromium.launch(channel ? { channel } : {});
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const copy = page.locator('#artifact-annotate-panel .copy-button');
    const dialog = page.getByRole('dialog', { name: 'Copy feedback' });
    return { p, base, context, page, errors, copy, dialog };
}

async function openReview(page, base) {
    await page.goto(`${base}plan.html`);
    const frame = page.frameLocator('#artifact-frame');
    await frame.getByRole('heading', { name: 'Plan', exact: true }).waitFor();
    await page.locator('#artifact-annotate-btn').click();
    return frame;
}

async function saveComment(page, text) {
    await page.getByRole('textbox', { name: 'Comment', exact: true }).fill(text);
    const saved = page.waitForResponse((response) => response.url().endsWith('/api/annotations') && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Add to review' }).click();
    assert.equal((await saved).status(), 200);
}

test('Chromium review: quote, visual pin, choices, live reload, real clipboard and reopen', { timeout: 60000 }, async (t) => {
    const { p, base, context, page, errors, copy, dialog } = await setup(t);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
    const frame = await openReview(page, base);
    await frame.getByText('Before the quoted passage after.').evaluate((element) => {
        const node = element.firstChild;
        const range = document.createRange();
        range.setStart(node, 7);
        range.setEnd(node, 25);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await page.getByText('"the quoted passage"', { exact: true }).waitFor();
    await page.getByText('Question', { exact: true }).click();
    await saveComment(page, '**Explain** the proposal.');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('textbox', { name: 'Edit comment' }).fill('Please **explain** the proposal.');
    const edited = page.waitForResponse((response) => response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    assert.equal((await edited).status(), 200);

    await page.getByRole('button', { name: 'Pin a visual' }).click();
    await frame.locator('svg[data-artifact-anchor]').click();
    await page.getByText('Pinned: Preview diagram').waitFor();
    const captured = page.waitForResponse((response) => response.url().endsWith('/api/clips'));
    await saveComment(page, 'Check the spacing.');
    assert.equal((await captured).status(), 200);

    const grid = frame.getByRole('radio', { name: 'Grid' });
    const intro = frame.getByRole('checkbox', { name: 'Intro' });
    const examples = frame.getByRole('checkbox', { name: 'Examples' });
    for (const control of [grid, intro, examples]) {
        const changed = page.waitForResponse((response) => response.request().method() === 'PUT');
        await control.check();
        assert.equal((await changed).status(), 200);
    }
    const decisionItems = page.locator('#artifact-annotate-panel .item').filter({ has: page.locator('.intent-label', { hasText: /^Decision$/ }) });
    assert.equal(await decisionItems.count(), 2);
    assert.equal(await decisionItems.getByRole('button', { name: 'Edit', exact: true }).count(), 0, 'decisions change only through their choices');
    assert.equal(await decisionItems.getByRole('button', { name: 'Delete', exact: true }).count(), 2);
    await frame.getByText('Source excerpt').click();
    await frame.getByText('Evidence passage').waitFor();

    const comment = page.getByRole('textbox', { name: 'Comment', exact: true });
    await comment.fill('Whole artifact free text.');
    await page.waitForFunction(() => !!window.__artifactEvents);
    p.ok(['update', 'plan', '-', '--review', 'review.json'], draft.replace('Before the quoted passage after.', 'New content replaces the passage.'));
    await frame.getByText('New content replaces the passage.').waitFor();
    assert.equal(await comment.inputValue(), 'Whole artifact free text.', 'live reload leaves the composer intact');
    await page.getByText('Original content changed', { exact: true }).waitFor();
    assert.ok(await grid.isChecked());
    assert.ok(await intro.isChecked());
    assert.ok(await examples.isChecked());

    await copy.click();
    await dialog.getByText('Feedback copied.', { exact: false }).waitFor();
    const text = await dialog.getByRole('textbox', { name: 'Feedback (Markdown)' }).inputValue();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
    assert.match(text, /Browser plan[\s\S]*plan\.md[\s\S]*Version:[\s\S]*Question \(stale anchor\)[\s\S]*> the quoted passage[\s\S]*Please \*\*explain\*\*/);
    assert.match(text, /Element:\*\* Preview diagram[\s\S]*Check the spacing/);
    assert.match(text, /Source file:\*\* none[\s\S]*Generated path:\*\* [^\n]*plan\.md/);
    assert.match(text, /Selected values:\*\* grid[\s\S]*Selected values:\*\* intro, examples[\s\S]*Whole artifact free text/);
    await page.evaluate(() => navigator.clipboard.writeText('replaced before retry'));
    await dialog.getByRole('button', { name: 'Copy again' }).click();
    await dialog.getByText('Feedback copied.', { exact: false }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
    await dialog.getByRole('button', { name: 'Close' }).click();
    const { data: saved } = await api(base, 'annotations?slug=plan');
    assert.equal(saved.annotations.length, 5);
    assert.ok(saved.annotations.every((a) => !a.sentAt));
    const annotationId = saved.annotations.find((a) => a.intent === 'question').id;
    p.ok(['answer', 'plan', annotationId, '-'], 'Inline answer for the quoted text.');
    await page.getByText('Reply: Inline answer for the quoted text.').waitFor();
    await openReview(page, base);
    await page.getByText('Whole artifact free text.', { exact: true }).waitFor();
    assert.ok(await grid.isChecked());
    assert.ok(await examples.isChecked());

    p.ok(['create', 'interactive', '-', '--kind', 'html'], `<!doctype html><html><head><title>Interactive artifact</title></head><body><button id="demo">Click me</button><script>window.marker = "</body>"; document.querySelector('#demo').onclick = () => document.querySelector('#demo').textContent = 'Script ran';</script></body></html>`);
    await page.goto(`${base}interactive.html`);
    const htmlFrame = page.frameLocator('#artifact-frame');
    await htmlFrame.getByRole('button', { name: 'Click me' }).click();
    await htmlFrame.getByRole('button', { name: 'Script ran' }).waitFor();
    assert.deepEqual(errors, []);
});

test('clipboard rejection stays truthful, exposes selectable Markdown and supports a successful retry', { timeout: 45000 }, async (t) => {
    const { page, base, errors, copy, dialog } = await setup(t);
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            write: () => new Promise((_resolve, reject) => {
                window.rejectClipboard = () => reject(new DOMException('Denied by test', 'NotAllowedError'));
            }),
            writeText: async (text) => { window.retriedClipboard = text; },
        } });
    });
    await openReview(page, base);
    await saveComment(page, 'Visible for manual copy.');
    await copy.click();
    const textBox = dialog.getByRole('textbox', { name: 'Feedback (Markdown)' });
    await textBox.waitFor();
    assert.equal(await dialog.getByText('Feedback copied.', { exact: false }).count(), 0, 'no success while write is pending');
    await page.evaluate(() => window.rejectClipboard());
    await dialog.getByText('The clipboard is not available.', { exact: false }).waitFor();
    const markdown = await textBox.inputValue();
    assert.match(markdown, /Visible for manual copy/);
    assert.deepEqual(await textBox.evaluate((node) => [document.activeElement === node, node.selectionStart, node.selectionEnd]), [true, 0, markdown.length]);
    assert.equal(await dialog.getByText('Feedback copied.', { exact: false }).count(), 0);
    await dialog.getByRole('button', { name: 'Copy again' }).click();
    await dialog.getByText('Feedback copied.', { exact: false }).waitFor();
    assert.equal(await page.evaluate(() => window.retriedClipboard), markdown);
    assert.deepEqual(errors, []);
});
