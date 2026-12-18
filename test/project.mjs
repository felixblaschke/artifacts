import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const cli = fileURLToPath(new URL('../artifacts.mjs', import.meta.url));

export function project(t) {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'artifacts-test-')));
    const servers = [];
    function run(args, input) {
        return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', input, timeout: 10000 });
    }
    function ok(args, input) {
        const result = run(args, input);
        assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr || result.error}`);
        return result.stdout.trim();
    }
    async function serve() {
        const child = spawn(process.execPath, [cli, 'serve'], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
        const exited = once(child, 'exit');
        const server = {
            async stop() {
                child.kill();
                await exited;
            },
        };
        servers.push(server);
        const line = new Promise((resolve, reject) => {
            let out = '', err = '';
            child.stdout.on('data', (data) => {
                out += data;
                if (out.includes('\n')) resolve(out.split('\n')[0]);
            });
            child.stderr.on('data', (data) => { err += data; });
            child.once('error', reject);
            child.once('exit', (code) => reject(new Error(`serve exited (${code}): ${err}`)));
        });
        return { ...server, base: await line };
    }
    t.after(async () => {
        await Promise.all(servers.map((server) => server.stop()));
        rmSync(cwd, { force: true, recursive: true });
    });
    return { cwd, dir: join(cwd, '.artifacts'), run, ok, serve };
}

export async function api(base, endpoint, method = 'GET', body) {
    const response = await fetch(new URL(`api/${endpoint}`, base), {
        method,
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() };
}
