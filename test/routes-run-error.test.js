import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { REFUSED_SECRET } = require('./fixtures/stub-client');
const fixture = fileURLToPath(new URL('./fixtures/call-route.js', import.meta.url));

// Builds the source of a script that logs in with clientSecret as its own credentials and runs mainBody as main().
// main() gets (vvClient, response, token) from scheduledscripts and (ffCollection, vvClient, response) from scripts.
function scriptText(clientSecret, mainBody) {
    const credentials = { clientId: 'key', clientSecret: clientSecret, userId: 'key', password: clientSecret };

    return 'exports.getCredentials = function () { return ' + JSON.stringify(credentials) + '; };\n'
        + 'exports.main = function () { ' + mainBody + ' };';
}

function callRoute(route, request) {
    const run = spawnSync(process.execPath, [fixture, route, JSON.stringify(request)], { encoding: 'utf8' });
    const result = run.stdout.split('\n').find((line) => line.indexOf('RESULT:') === 0);

    if (!result) {
        throw new Error('The route fixture wrote no RESULT line. stdout: ' + run.stdout + ' stderr: ' + run.stderr);
    }

    return JSON.parse(result.slice('RESULT:'.length));
}

describe.each([
    { route: 'scripts', response: 'arguments[2]' },
    { route: 'scheduledscripts', response: 'arguments[1]' }
])('the $route route', ({ route, response }) => {
    it('names load-failed when the script cannot load', () => {
        const called = callRoute(route, {
            query: { id: 'run-error-unloadable-' + route },
            body: { script: 'exports.main = function ( {;', baseUrl: 'https://example.com/', token: 't' }
        });

        expect(called.headers['vv-run-error']).toBe('load-failed');
    });

    it('names the identity source unresolved when the script cannot load', () => {
        const called = callRoute(route, {
            query: { id: 'run-error-unloadable-source-' + route },
            body: { script: 'exports.main = function ( {;', baseUrl: 'https://example.com/', token: 't' }
        });

        expect(called.headers['vv-identity-source']).toBe('unresolved');
    });

    it('names identity-missing when the run carries no identity', () => {
        const called = callRoute(route, {
            query: { id: 'run-error-no-identity-' + route },
            body: { script: 'exports.main = function () {};', baseUrl: 'https://example.com/', token: 't' }
        });

        expect(called.headers['vv-run-error']).toBe('identity-missing');
    });

    it('names login-failed when the login is refused', () => {
        const called = callRoute(route, {
            query: { id: 'run-error-refused-' + route },
            body: { script: scriptText(REFUSED_SECRET, ''), baseUrl: 'https://example.com/', token: 't' }
        });

        expect(called.headers['vv-run-error']).toBe('login-failed');
    });

    it('answers a refused login with the legacy login-failure body', () => {
        const called = callRoute(route, {
            query: { id: 'run-error-refused-body-' + route },
            body: { script: scriptText(REFUSED_SECRET, ''), baseUrl: 'https://example.com/', token: 't' }
        });

        expect(called.responses).toEqual([{ status: 200, body: { code: 401, error: 'Unable to acquire access token' } }]);
    });

    it('names script-error when main() throws before it answers', () => {
        const called = callRoute(route, {
            query: { id: 'run-error-throws-' + route },
            body: { script: scriptText('accepted-secret', 'throw new Error("thrown by main");'), baseUrl: 'https://example.com/', token: 't' }
        });

        expect(called.headers['vv-run-error']).toBe('script-error');
    });

    it('sends no run error with the script\'s own error response', () => {
        const called = callRoute(route, {
            query: { id: 'run-error-own-answer-' + route },
            body: {
                script: scriptText('accepted-secret', response + '.json(200, ["Error", "the script\'s own error"]);'),
                baseUrl: 'https://example.com/',
                token: 't'
            }
        });

        expect(called.responses).toEqual([{ status: 200, body: ['Error', 'the script\'s own error'] }]);
        expect(called.headers['vv-run-error']).toBe(undefined);
    });
});

describe('the scheduledscripts route', () => {
    it('answers a throw from main() with the legacy login-failure body', () => {
        const called = callRoute('scheduledscripts', {
            query: { id: 'run-error-throws-body' },
            body: { script: scriptText('accepted-secret', 'throw new Error("thrown by main");'), baseUrl: 'https://example.com/', token: 't' }
        });

        expect(called.responses).toEqual([{ status: 200, body: { code: 401, error: 'Unable to acquire access token' } }]);
    });

    it('leaves the early response alone when main() throws after it', () => {
        const called = callRoute('scheduledscripts', {
            query: { id: 'run-error-throws-late' },
            body: {
                script: scriptText('accepted-secret', 'arguments[1].json(200, { started: true }); throw new Error("thrown after answering");'),
                baseUrl: 'https://example.com/',
                token: 't'
            }
        });

        expect(called.responses).toEqual([{ status: 200, body: { started: true } }]);
        expect(called.headers['vv-run-error']).toBe(undefined);
    });

    it('logs no route answer when main() throws after its early response', () => {
        const called = callRoute('scheduledscripts', {
            query: { id: 'run-error-throws-late-log' },
            body: {
                script: scriptText('accepted-secret', 'arguments[1].json(200, { started: true }); throw new Error("thrown after answering");'),
                baseUrl: 'https://example.com/',
                token: 't'
            }
        });

        expect(called.logFile).toContain('thrown after answering');
        expect(called.logFile).not.toContain('response returned');
    });

    it('names load-failed when the script it runs by name cannot load', () => {
        const called = callRoute('scheduledscripts', {
            query: { name: 'no-such-scheduled-script' },
            body: {}
        });

        expect(called.headers).toEqual({ 'vv-identity-source': 'unresolved', 'vv-run-error': 'load-failed' });
    });
});
