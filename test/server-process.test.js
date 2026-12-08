import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

const app = fileURLToPath(new URL('../lib/VVRestApi/VVRestApiNodeJs/app.js', import.meta.url));

const running = [];
const tempFolders = [];

/**
 * Starts the server on a free port in a new temporary working folder; afterEach kills it and deletes the folder.
 * @param {object} [env] - Extra environment variables; they override PORT=0 and LOG_TO_FILE=false.
 * @returns {Promise<{ child: import('node:child_process').ChildProcess, port: number, output: () => string, waitForOutput: (text: string) => Promise<void> }>}
 *   Resolves once the server is listening and rejects if it exits first. `output` returns its stdout
 *   and stderr so far; `waitForOutput` resolves once that output contains `text`.
 */
function startServer(env) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-server-'));

    tempFolders.push(cwd);
    const child = spawn(process.execPath, [app], {
        cwd: cwd,
        env: Object.assign({}, process.env, { PORT: '0', LOG_TO_FILE: 'false' }, env)
    });
    let output = '';
    const waiting = [];

    running.push(child);

    const waitForOutput = (text) => new Promise((resolve) => {
        waiting.push({ text: text, resolve: resolve });
        collect('');
    });

    function collect(chunk) {
        output += chunk;
        waiting.filter((wait) => output.indexOf(wait.text) >= 0).forEach((wait) => wait.resolve());
    }

    child.stdout.on('data', collect);
    child.stderr.on('data', collect);

    return new Promise((resolve, reject) => {
        const listen = () => {
            const listening = /listening on port (\d+)/.exec(output);

            if (listening && Number(listening[1]) > 0) {
                resolve({ child: child, port: Number(listening[1]), output: () => output, waitForOutput: waitForOutput });
            }
        };

        child.stdout.on('data', listen);
        child.stderr.on('data', listen);
        child.on('exit', (code) => reject(new Error('The server exited with code ' + code + ' before it listened. Output: ' + output)));
    });
}

const scriptFiles = fileURLToPath(new URL('../lib/VVRestApi/VVRestApiNodeJs/files/', import.meta.url));
const postedIds = [];

/**
 * Posts a script to the server's scripts route without waiting for the response, and ignores request errors.
 * @param {number} port
 * @param {string} id - The run id; the server writes the script to files/<id>.js, which afterEach deletes.
 * @param {string} script - The script source.
 */
function postScript(port, id, script) {
    postedIds.push(id);

    fetch('http://127.0.0.1:' + port + '/scripts?id=' + id, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ script: script, baseUrl: 'http://127.0.0.1:1/', token: 't' })
    }).catch(() => { });
}

afterEach(() => {
    postedIds.splice(0).forEach((id) => fs.rmSync(path.join(scriptFiles, id + '.js'), { force: true }));

    running.splice(0).forEach((child) => {
        if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
        }
    });

    tempFolders.splice(0).forEach((folder) => fs.rmSync(folder, { recursive: true, force: true }));
});

describe('the health check', () => {
    it('reports healthy with the package version and the image build number', async () => {
        const server = await startServer({ build: '20261204.1.manual' });

        const response = await fetch('http://127.0.0.1:' + server.port + '/hc');

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ Status: 'Healthy', Version: require('../package.json').version, BuildNumber: '20261204.1.manual' });
    });

    it.each(['/node/hc', '/vvnodeserver/hc', '/node/vvnodeserver/hc'])('answers on %s, as the other routes answer on their prefixes', async (route) => {
        const server = await startServer();

        const response = await fetch('http://127.0.0.1:' + server.port + route);

        expect(response.status).toBe(200);
        expect((await response.json()).Status).toBe('Healthy');
    });
});

describe('a script that fails after it loads', () => {
    it('leaves the server running when it throws inside a callback', async () => {
        const server = await startServer();

        postScript(server.port, 'late-throw-' + process.pid, 'setTimeout(function () { throw new Error("thrown in a callback"); }, 0);\nexports.main = function () { };');
        await server.waitForOutput('Uncaught error from a running script');

        expect(server.child.exitCode).toBeNull();
        expect((await fetch('http://127.0.0.1:' + server.port + '/hc')).status).toBe(200);
    });

    it('leaves the server running when it leaves a promise rejection unhandled', async () => {
        const server = await startServer();

        postScript(server.port, 'unhandled-rejection-' + process.pid, 'Promise.reject(new Error("rejected with no handler"));\nexports.main = function () { };');
        await server.waitForOutput('Uncaught error from a running script');

        expect(server.child.exitCode).toBeNull();
        expect((await fetch('http://127.0.0.1:' + server.port + '/hc')).status).toBe(200);
    });

    it('logs the cause of the error, which holds the reason fetch failed', async () => {
        const server = await startServer();

        postScript(server.port, 'fetch-failed-' + process.pid, 'fetch("http://127.0.0.1:1/");\nexports.main = function () { };');
        await server.waitForOutput('Caused by: Error: bad port');
    });
});

describe('startup', () => {
    it('exits with an error code when it cannot listen', async () => {
        const first = await startServer();

        await expect(startServer({ PORT: String(first.port) })).rejects.toThrow(/exited with code [1-9]/);
    });
});

describe('shutdown', () => {
    it('exits cleanly on SIGTERM when no run is in progress', async () => {
        const server = await startServer();
        const exited = new Promise((resolve) => server.child.on('exit', (code, signal) => resolve({ code: code, signal: signal })));

        server.child.kill('SIGTERM');

        expect(await exited).toEqual({ code: 0, signal: null });
    });
});

describe('security headers', () => {
    it('tells browsers not to sniff content types and does not name the framework', async () => {
        const server = await startServer();

        const response = await fetch('http://127.0.0.1:' + server.port + '/hc');

        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
        expect(response.headers.has('x-powered-by')).toBe(false);
    });

    it('lets other sites embed responses and leaves the content of customer script responses unrestricted', async () => {
        const server = await startServer();

        const response = await fetch('http://127.0.0.1:' + server.port + '/hc');

        expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
        expect(response.headers.has('content-security-policy')).toBe(false);
        expect(response.headers.has('x-frame-options')).toBe(false);
    });
});
