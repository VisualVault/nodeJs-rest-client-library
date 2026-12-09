import { createServer } from 'node:http';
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

// Answers every request with an empty envelope and records the method, URL and body it received.
async function startStudioApi() {
    const requests = [];
    const server = createServer((req, res) => {
        let body = '';

        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
            requests.push({ method: req.method, url: req.url, body });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"meta":{"status":200},"data":null}');
        });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    return { requests, url: 'http://127.0.0.1:' + server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

// A client whose studioApi is the package's real one, pointed at studioApiUrl. Its VVCore scripts and
// scheduledProcess managers reject, so a call that falls through to VVCore fails the test.
async function packageClientAt(studioApiUrl) {
    const client = {
        configuration: {
            getStudioApiConfig: async () => JSON.stringify({ data: { isEnabled: true, studioApiUrl } })
        },
        scripts: { runWebService: () => Promise.reject(new Error('VVCore runWebService called')) },
        scheduledProcess: { postCompletion: () => Promise.reject(new Error('VVCore postCompletion called')) }
    };
    const session = () => ({ tokenType: 'jwt', accessToken: 'token', expirationDate: new Date(Date.now() + 3600000) });
    const jwtSession = { ...session(), createCopy: session };

    await require('visualvault-api').VVClient.prototype.createStudioApi.call(client, jwtSession);

    return client;
}

describe('the StudioApi redirects', () => {
    it('send the postCompletion message to StudioApi in a JSON body, with only action and result in the URL', async () => {
        const studioApi = await startStudioApi();

        try {
            const client = await packageClientAt(studioApi.url);
            const messageLongerThanARequestLine = 'Error: '.padEnd(20000, 'x');

            applyStudioApiRedirects(client);
            await client.scheduledProcess.postCompletion('run-1', 'complete', false, messageLongerThanARequestLine);

            const [request] = studioApi.requests;
            const url = new URL(request.url, studioApi.url);

            expect(Object.fromEntries(url.searchParams)).toEqual({ action: 'complete', result: 'false' });
            expect(JSON.parse(request.body)).toEqual({ message: messageLongerThanARequestLine });
        } finally {
            await studioApi.close();
        }
    });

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
