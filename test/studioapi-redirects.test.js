import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { applyStudioApiRedirects } = require('../lib/VVRestApi/VVRestApiNodeJs/compat/studioApiRedirects');

// A client shaped like an authenticated visualvault-api client: each method records its call and
// answers with the value the test gave it.
function clientWith(answers) {
    const calls = [];
    const recorder = (name) => (...args) => {
        calls.push({ name, args });

        return answers[name] ?? Promise.resolve(name + ' answered');
    };

    return {
        calls,
        scripts: { runWebService: recorder('vvcore.runWebService') },
        scheduledProcess: { postCompletion: recorder('vvcore.postCompletion') },
        studioApi: {
            microservices: {
                run: recorder('studioApi.run'),
                complete: recorder('studioApi.complete')
            }
        }
    };
}

describe('the StudioApi redirects', () => {
    it('send postCompletion to StudioApi complete without the action', async () => {
        const client = clientWith({});

        applyStudioApiRedirects(client);

        await expect(client.scheduledProcess.postCompletion('run-1', 'complete', true, 'done')).resolves.toBe('studioApi.complete answered');
        expect(client.calls).toEqual([{ name: 'studioApi.complete', args: ['run-1', true, 'done'] }]);
    });

    it('send runWebService to StudioApi run', async () => {
        const client = clientWith({});

        applyStudioApiRedirects(client);

        await expect(client.scripts.runWebService('Called', { a: 1 }, 'user-1')).resolves.toBe('studioApi.run answered');
        expect(client.calls).toEqual([{ name: 'studioApi.run', args: ['Called', { a: 1 }, 'user-1'] }]);
    });

    it.each([
        ['postCompletion', (client) => client.scheduledProcess.postCompletion('run-1', 'complete', true, 'done')],
        ['runWebService', (client) => client.scripts.runWebService('Called', {}, null)]
    ])('reject %s and never call VVCore when the tenant has no StudioApi', async (label, call) => {
        const client = clientWith({});

        client.studioApi = null;
        applyStudioApiRedirects(client);

        await expect(call(client)).rejects.toThrow(/StudioApi is not enabled/);
        expect(client.calls).toEqual([]);
    });

    it('give runWebService the StudioApi not-found answer, with no retry on VVCore', async () => {
        const notFound = '{"meta":{"status":404,"errors":[{"code":"microservice-not-found"}]}}';
        const client = clientWith({ 'studioApi.run': Promise.reject(new Error(notFound)) });

        applyStudioApiRedirects(client);

        await expect(client.scripts.runWebService('Missing', {}, null)).rejects.toThrow(notFound);
        expect(client.calls.map((c) => c.name)).toEqual(['studioApi.run']);
    });
});
