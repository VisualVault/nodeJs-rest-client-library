import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const fixture = fileURLToPath(new URL('./fixtures/call-route.js', import.meta.url));

function callRoute(route, request) {
    const run = spawnSync(process.execPath, [fixture, route, JSON.stringify(request)], { encoding: 'utf8' });
    const result = run.stdout.split('\n').find((line) => line.indexOf('RESULT:') === 0);

    if (!result) {
        throw new Error('The route fixture wrote no RESULT line. stdout: ' + run.stdout + ' stderr: ' + run.stderr);
    }

    // winston writes info lines to stdout and error lines to stderr; a log check needs both.
    return Object.assign(JSON.parse(result.slice('RESULT:'.length)), { log: run.stdout + run.stderr });
}

describe.each(['scheduledscripts', 'scripts'])('the %s route', (route) => {
    it('sets no completion-target header for a request that names a completionTarget', () => {
        const called = callRoute(route, {
            query: { id: 'run-fields-object-' + route },
            body: { script: 'exports.main = function () {};', baseUrl: 'https://example.com/', token: 'run-1', completionTarget: 'studioapi' }
        });

        expect(called.headers).toEqual({ 'vv-identity-source': 'unresolved', 'vv-run-error': 'identity-missing' });
        expect(called.error).toBe(null);
    });

    it('sets no completion-target header for a Key/Value array body that names a completionTarget', () => {
        const called = callRoute(route, {
            query: { id: 'run-fields-array-' + route },
            body: [
                { Key: 'script', Value: 'exports.main = function () {};' },
                { Key: 'baseUrl', Value: 'https://example.com/' },
                { Key: 'token', Value: 'run-1' },
                { Key: 'completionTarget', Value: 'studioapi' }
            ]
        });

        expect(called.headers).toEqual({ 'vv-identity-source': 'unresolved', 'vv-run-error': 'identity-missing' });
        expect(called.error).toBe(null);
    });
});

describe('the scheduledscripts route', () => {
    it('keeps an unreadable runContext out of the log', () => {
        const called = callRoute('scheduledscripts', {
            body: {
                script: 'exports.main = function () {};',
                baseUrl: 'https://example.com/',
                token: 'run-1',
                runContext: '{"secrets":{"clientSecret":"not-in-the-log"'
            }
        });

        expect(called.log).not.toContain('not-in-the-log');
        expect(called.error).toBe(null);
    });
});
