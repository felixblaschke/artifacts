import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { api, project } from './project.mjs';

const markdown = '# Review\n\nBefore target quote after.\n';
const html = '<!doctype html><html><head><title>Native title</title></head><body><p>Full page</p><script>window.original = "</body>";</script></body></html>';
const quote = {
    id: 'note', intent: 'question', quote: { exact: 'target quote', prefix: 'Before', suffix: 'after.' },
    comment: 'Can you explain **this**?', createdAt: '2026-01-01T00:00:00Z',
};

test('CLI creates, updates, lists and serves Markdown and complete HTML in its own project', { timeout: 25000 }, async (t) => {
    const p = project(t);
    assert.deepEqual(JSON.parse(p.ok(['list', '--json'])), []);
    assert.equal(p.ok(['create', 'sample', '-', '--title', 'Review sample'], markdown), join(p.dir, 'sample.html'));
    assert.equal(readFileSync(join(p.dir, 'sample.md'), 'utf8'), markdown);
    writeFileSync(join(p.cwd, 'page.html'), html);
    p.ok(['create', 'interactive', 'page.html', '--title', 'Custom HTML']);
    assert.match(readFileSync(join(p.dir, 'interactive.html'), 'utf8'), /<title>Custom HTML<\/title>/);
    assert.match(readFileSync(join(p.dir, 'interactive.html'), 'utf8'), /window.original = "<\/body>"/);
    assert.match(p.run(['create', 'sample', '-'], markdown).stderr, /already exists/);
    assert.match(p.run(['update', 'missing', '-'], markdown).stderr, /does not exist/);
    assert.match(p.run(['create', '..', '-'], markdown).stderr, /portable slug/);
    assert.match(p.run(['open', '--url']).stderr, /No server/);
    const server = await p.serve();
    const { base } = server;
    assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.equal(p.ok(['open', 'sample', '--url']), `${base}sample.html`);
    assert.match(p.run(['serve']).stderr, /already running/);
    assert.match(await (await fetch(base)).text(), /Custom HTML/);
    assert.deepEqual(JSON.parse(p.ok(['list', '--json'])).map(({ slug, kind, url }) => [slug, kind, url]).sort(), [
        ['interactive', 'html', `${base}interactive.html`], ['sample', 'markdown', `${base}sample.html`],
    ]);
    const state = await api(base, 'annotations?slug=sample');
    const saved = await api(base, 'annotations', 'PUT', { slug: 'sample', revision: state.data.revision, annotations: [quote] });
    assert.equal(saved.status, 200);
    assert.equal((await api(base, 'annotations', 'PUT', { slug: 'sample', revision: state.data.revision, annotations: [] })).status, 409);
    const exported = await api(base, 'feedback', 'POST', { slug: 'sample', annotations: [quote] });
    assert.equal(exported.status, 200);
    assert.match(exported.data.feedback, /\*\*Title:\*\* Review sample/);
    assert.match(exported.data.feedback, /sample\.md/);
    assert.match(exported.data.feedback, /\*\*Version:\*\* [\da-f]{12}/);
    assert.match(exported.data.feedback, /source line 3[\s\S]*> target quote[\s\S]*\*\*Before:\*\* Before[\s\S]*Can you explain \*\*this\*\*/);
    assert.equal((await api(base, 'annotations?slug=sample')).data.revision, saved.data.revision, 'copy does not archive or mutate the sidecar');
    p.ok(['answer', 'sample', 'note', '-'], 'Inline explanation');
    const events = await fetch(`${base}events?slug=sample`);
    const reader = events.body.getReader();
    assert.match(Buffer.from((await reader.read()).value).toString(), /connected/);
    p.ok(['update', 'sample', '-'], '# Revised\n\nNew content.');
    let received = '';
    while (!received.includes('event: reload\ndata: sample')) {
        const { value, done } = await reader.read();
        assert.equal(done, false, 'SSE remains connected until the update');
        received += Buffer.from(value).toString();
    }
    await reader.cancel();
    p.ok(['update', 'interactive', '-', '--kind', 'html'], html.replace('Full page', 'Revised full page'));
    assert.match(readFileSync(join(p.dir, 'interactive.html'), 'utf8'), /Revised full page/);
    const diff = await (await fetch(`${base}api/revision?slug=sample`)).text();
    assert.match(diff, /Source changes[\s\S]*Markdown source[\s\S]*target quote[\s\S]*New content/);
    const feedback = (await api(base, 'feedback', 'POST', { slug: 'sample', annotations: (await api(base, 'annotations?slug=sample')).data.annotations })).data.feedback;
    assert.notEqual(feedback.match(/\*\*Version:\*\* ([\da-f]+)/)[1], exported.data.feedback.match(/\*\*Version:\*\* ([\da-f]+)/)[1]);
    assert.match(feedback, /Question \(stale anchor\)[\s\S]*Inline explanation/);
    await server.stop();
    assert.match(p.run(['open', '--url']).stderr, /No server/);
    const restarted = await p.serve();
    assert.equal(restarted.base, base, 'server reuses its port when available');
    assert.equal((await api(base, 'annotations?slug=sample')).data.annotations[0].reply, 'Inline explanation');
});


test('feedback flags decisions whose question or choice is no longer offered', async () => {
    const { renderReviewContent } = await import('../lib/review.js');
    const { artifactDecisions, isStale } = await import('../lib/feedback.js');
    const html = renderReviewContent('<html><body><p>Doc</p></body></html>', [
        { id: 'layout', question: 'Layout?', options: [{ value: 'grid & "dense"', label: 'Grid' }, { value: 'list', label: 'List' }] },
    ], []);
    const decisions = artifactDecisions(html);
    const decision = (decisionId, decisionValues) => ({ intent: 'decision', decisionId, decisionValues });
    assert.deepEqual([...decisions.get('layout')], ['grid & "dense"', 'list']);
    assert.equal(isStale(decision('layout', ['grid & "dense"']), '', decisions), false);
    assert.equal(isStale(decision('layout', []), '', decisions), false, 'clearing a choice stays valid');
    assert.equal(isStale(decision('layout', ['table']), '', decisions), true);
    assert.equal(isStale(decision('removed', ['grid']), '', decisions), true);
});

test('feedback separates the editable input file from the generated path and marks stale decisions', { timeout: 25000 }, async (t) => {
    const p = project(t);
    const review = { decisions: [
        { id: 'layout', question: 'Layout?', options: [{ value: 'grid', label: 'Grid' }, { value: 'list', label: 'List' }] },
        { id: 'tone', question: 'Tone?', options: [{ value: 'formal', label: 'Formal' }, { value: 'casual', label: 'Casual' }] },
    ] };
    writeFileSync(join(p.cwd, 'review.json'), JSON.stringify(review));
    writeFileSync(join(p.cwd, 'draft.md'), markdown);
    writeFileSync(join(p.cwd, 'page.html'), html);
    p.ok(['create', 'doc', 'draft.md', '--review', 'review.json']);
    p.ok(['create', 'page', 'page.html']);
    const { base } = await p.serve();
    const at = '2026-01-01T00:00:00Z';
    const decision = (id, decisionId, decisionValues) => ({ id, intent: 'decision', decisionId, decisionValues, comment: `${decisionId}: ${decisionValues}`, createdAt: at });
    const entries = [decision('d1', 'layout', ['grid']), decision('d2', 'tone', ['formal']), quote];
    const feedback = async (slug, annotations = entries) => (await api(base, 'feedback', 'POST', { slug, annotations })).data.feedback;

    let text = await feedback('doc');
    assert.match(text, new RegExp(`\\*\\*Source file:\\*\\* ${join(p.cwd, 'draft.md').replace(/[\\.]/g, '\\$&')}\\n- \\*\\*Generated path:\\*\\* ${join(p.dir, 'doc.md').replace(/[\\.]/g, '\\$&')}`));
    assert.match(text, /\(3 review entries · 0 stale\)/);
    assert.match(await feedback('page', [quote]), new RegExp(`Source file:\\*\\* ${join(p.cwd, 'page.html').replace(/[\\.]/g, '\\$&')}[\\s\\S]*Generated path:\\*\\* ${join(p.dir, 'page.html').replace(/[\\.]/g, '\\$&')}`));

    const revised = { decisions: [{ id: 'layout', question: 'Layout?', options: [{ value: 'list', label: 'List' }, { value: 'cards', label: 'Cards' }] }] };
    writeFileSync(join(p.cwd, 'review.json'), JSON.stringify(revised));
    p.ok(['update', 'doc', '-', '--review', 'review.json'], markdown);
    text = await feedback('doc');
    assert.match(text, /Source file:\*\* none \(last create\/update read stdin\)/, 'stdin replaces the earlier input path');
    assert.doesNotMatch(text, /draft\.md/);
    assert.match(text, /1\. Decision \(stale decision[^\n]*\n[\s\S]*2\. Decision \(stale decision[\s\S]*3\. Question\n/);
    assert.match(text, /\(3 review entries · 2 stale\)/);
    assert.match(await feedback('doc', [decision('d1', 'layout', ['cards'])]), /1\. Decision\n[\s\S]*· 0 stale/);

    rmSync(join(p.dir, 'page.input.json'));
    assert.match(await feedback('page', [quote]), /Source file:\*\* not recorded\n- \*\*Generated path:/, 'artifacts without a record still export');
    assert.equal((await fetch(`${base.replace('127.0.0.1', 'localhost')}c/doc.input.json`)).status, 404);
});
