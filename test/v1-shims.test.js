import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

const { VVClient } = require('visualvault-api');
const { applyModuleShims, applyV1Shims } = require('../lib/VVRestApi/VVRestApiNodeJs/compat/v1Shims');
const { applyStudioApiRedirects } = require('../lib/VVRestApi/VVRestApiNodeJs/compat/studioApiRedirects');

// Port 1 is never listening, so every request rejects at once without DNS or egress.
const unreachable = 'http://127.0.0.1:1/';

const parsedOkBody = { meta: { status: 200, statusMsg: 'OK', errors: [] }, data: {} };
const okBody = JSON.stringify(parsedOkBody);

let recorder = null;
let recorded = [];
let responseBody = okBody;

beforeAll(async () => {
    recorder = createServer((req, res) => {
        recorded.push({ method: req.method, url: req.url });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(responseBody);
    });

    await new Promise((resolve) => recorder.listen(0, '127.0.0.1', resolve));
});

afterAll(() => new Promise((resolve) => recorder.close(resolve)));

function newClient(baseUrl, apiUrl) {
    return new VVClient({
        tokenType: 'jwt',
        baseUrl: baseUrl,
        apiUrl: apiUrl,
        customerAlias: 'c',
        databaseAlias: 'd',
        accessToken: 't',
        expirationDate: new Date(Date.now() + 3600000)
    });
}

function shimmedClientFor(baseUrl, apiUrl, script) {
    const client = newClient(baseUrl, apiUrl);

    applyV1Shims(client, script);

    return client;
}

function recordingClient({ body = okBody, script } = {}) {
    recorded = [];
    responseBody = body;

    return shimmedClientFor('http://127.0.0.1:' + recorder.address().port + '/', 'api/v1/c/d', script);
}

function shimmedClient() {
    return shimmedClientFor(unreachable, 'api/v1/');
}

describe('the v1 promise shim', () => {
    it('lets a failed call be caught with .fail()', async () => {
        const client = shimmedClient();

        let caught = null;
        await client.indexFields.getIndexFields({}).fail(function (error) {
            caught = error;
        });

        expect(caught).toBeInstanceOf(Error);
    });
    it('runs .fin() after a call settles', async () => {
        const client = shimmedClient();

        let ran = false;
        await client.indexFields.getIndexFields({}).fin(function () {
            ran = true;
        }).fail(function () {});

        expect(ran).toBe(true);
    });
    it('accepts a .progress() handler on the chain', async () => {
        const client = shimmedClient();

        const pending = client.indexFields.getIndexFields({});

        expect(pending.progress).toBeTypeOf('function');
        await pending.progress(function () {}).fail(function () {});
    });
    it('still resolves to the v2 value under await', async () => {
        const client = shimmedClient();
        client.notificationsApi = { isEnabled: true, users: { forceUIRefresh: async () => 'v2 payload' } };

        applyV1Shims(client);

        expect(await client.notificationsApi.users.forceUIRefresh('user-id')).toBe('v2 payload');
    });
    it('sends putIndexFields to the addIndexFieldToFolder endpoint', async () => {
        const client = recordingClient();

        await client.indexFields.putIndexFields('field-1', 'folder-9');

        expect(recorded).toEqual([
            { method: 'PUT', url: '/api/v1/c/d/indexfields/field-1/folders/folder-9' }
        ]);
    });
    it('sets the returnField values on the forms manager itself', () => {
        const client = shimmedClient();

        const field = client.forms.returnField('f-1', 'Status', 'Approved', true, 'needs review');

        expect(client.forms).toMatchObject({
            id: 'f-1',
            name: 'Status',
            value: 'Approved',
            isError: true,
            errorMessage: 'needs review'
        });
        expect(field.name).toBe('Status');
    });
    it('maps the old docApi method paths onto docApi.documents', async () => {
        const client = shimmedClient();
        const calls = [];
        const record = (name) => async (...args) => {
            calls.push([name, ...args]);

            return name;
        };

        client.docApi = {
            isEnabled: true,
            documents: {
                GetRevision: record('GetRevision'),
                getDocumentOcrStatus: record('getDocumentOcrStatus'),
                updateDocumentOcrStatus: record('updateDocumentOcrStatus'),
                search: record('search')
            }
        };

        applyV1Shims(client);

        expect(await client.docApi.GetRevision('rev-1')).toBe('GetRevision');
        await client.docApi.getDocumentOcrStatus('rev-1');
        await client.docApi.updateDocumentOcrStatus('rev-1', { status: 2 });
        await client.docApi.search([], ['folder-1'], [], 'name');

        expect(calls).toEqual([
            ['GetRevision', 'rev-1'],
            ['getDocumentOcrStatus', 'rev-1'],
            ['updateDocumentOcrStatus', 'rev-1', { status: 2 }],
            ['search', [], ['folder-1'], [], 'name']
        ]);
    });
    it('maps the old objectsApi method paths onto its models and objects managers', async () => {
        const client = shimmedClient();
        const calls = [];
        const record = (name) => async (...args) => {
            calls.push([name, ...args]);

            return name;
        };

        client.objectsApi = {
            isEnabled: true,
            models: { getModels: record('getModels'), getModelById: record('getModelById') },
            objects: {
                getObject: record('getObject'),
                getObjectsByModelId: record('getObjectsByModelId'),
                createObject: record('createObject'),
                updateObject: record('updateObject'),
                deleteObject: record('deleteObject')
            }
        };

        applyV1Shims(client);

        expect(await client.objectsApi.getModels()).toBe('getModels');
        await client.objectsApi.getModelById('model-1');
        await client.objectsApi.getObject('object-1');
        await client.objectsApi.getObjectsByModelId('model-1', {});
        await client.objectsApi.createObject('model-1', {});
        await client.objectsApi.updateObject('object-1', 'rev-1', {});
        await client.objectsApi.deleteObject('object-1');

        expect(calls.map((call) => call[0])).toEqual([
            'getModels',
            'getModelById',
            'getObject',
            'getObjectsByModelId',
            'createObject',
            'updateObject',
            'deleteObject'
        ]);
    });
    it('adds no method to a disabled or absent extended API', () => {
        const client = shimmedClient();
        client.objectsApi = { isEnabled: false, baseUrl: null };

        applyV1Shims(client);

        expect(client.docApi).toBeNull();
        expect(client.objectsApi.getModels).toBeUndefined();
        expect(client.objectsApi.getObject).toBeUndefined();
    });
});

describe('the v1 result shim', () => {
    it('resolves a call that sent a body with the parsed response', async () => {
        const client = recordingClient();

        const result = await client.library.postFolderByPath({}, { description: 'd' }, '/Reports');

        expect(result).toEqual(parsedOkBody);
    });
    it('resolves a call that sent no body with the response text', async () => {
        const client = recordingClient();

        const result = await client.library.putFolder({}, null, 'folder-1');

        expect(result).toBe(okBody);
    });
    it('resolves a method that builds its own body with the parsed response', async () => {
        const client = recordingClient();

        const result = await client.forms.setFieldImage('form-1', 'field-1', 'image-1');

        expect(result).toEqual(parsedOkBody);
    });
    it('keeps a response that is not JSON as text', async () => {
        const client = recordingClient({ body: 'Folder created' });

        const result = await client.library.putFolder({}, { description: 'd' }, 'folder-1');

        expect(result).toBe('Folder created');
    });
    it('parses a sub-API result under its 2.x path and its 1.2.0 alias', async () => {
        const client = shimmedClient();
        client.docApi = { isEnabled: true, documents: { search: async () => '{"data":[]}' } };

        applyV1Shims(client);

        expect(await client.docApi.documents.search([], ['folder-1'])).toEqual({ data: [] });
        expect(await client.docApi.search([], ['folder-1'])).toEqual({ data: [] });
    });
    function redirectedClient() {
        const client = newClient(unreachable, 'api/v1/');
        client.studioApi = { isEnabled: true, microservices: { run: async () => '{"data":"done"}' } };

        applyStudioApiRedirects(client);
        applyV1Shims(client);

        return client;
    }

    it('parses the result of a web service run through the scripts manager', async () => {
        const client = redirectedClient();

        expect(await client.scripts.runWebService('ws', [{ name: 'a', value: 1 }])).toEqual({ data: 'done' });
    });
    it('leaves the result of a web service run through the StudioApi microservices manager as text', async () => {
        const client = redirectedClient();

        expect(await client.studioApi.microservices.run('ws', [{ name: 'a', value: 1 }])).toBe('{"data":"done"}');
    });
    it.each([
        ['a GET', (client) => client.library.getFolders({})],
        ['a POST that sends no body', (client) => client.forms.relateForm('form-1', 'form-2')],
        ['a file upload', (client) => client.files.postFile({ documentId: 'doc-1', fileName: 'a.txt' }, Buffer.from('a'))]
    ])('leaves the result of %s as text', async (_kind, call) => {
        const client = recordingClient();

        expect(await call(client)).toBe(okBody);
    });
    it('hands the parsed result to a Q chain', async () => {
        const client = recordingClient();

        let finished = false;
        const result = await client.documents.postDoc({ name: 'a.txt' }).fin(function () {
            finished = true;
        });

        expect({ result, finished }).toEqual({
            result: parsedOkBody,
            finished: true
        });
    });
    it('rejects a failed call that sent a body with the original error', async () => {
        const client = shimmedClient();
        const failure = new Error('Model not found');
        client.objectsApi = { isEnabled: true, objects: { createObject: () => Promise.reject(failure) } };

        applyV1Shims(client);

        let caught = null;
        await client.objectsApi.createObject('model-1', { name: 'a' }).fail(function (error) {
            caught = error;
        });

        expect(caught).toBe(failure);
    });
});

describe('the clientCompatibility declaration', () => {
    function clientFor(script) {
        return shimmedClientFor(unreachable, 'api/v1/', script);
    }

    it('leaves the client unshimmed for a script that declares v2', async () => {
        const client = clientFor({ clientCompatibility: 'v2' });

        expect(client.indexFields.putIndexFields).toBeUndefined();

        const pending = client.indexFields.getIndexFields({});

        expect(pending.fail).toBeUndefined();
        // The request to the unreachable port always rejects; the test only checks the promise type.
        await pending.catch(() => {});
    });

    it('leaves the response text of a call that sent a body for a script that declares v2', async () => {
        const client = recordingClient({ script: { clientCompatibility: 'v2' } });

        const result = await client.documents.postDoc({ name: 'a.txt' });

        expect(result).toBe(okBody);
    });

    it('shims the client for a script that declares v1', () => {
        const client = clientFor({ clientCompatibility: 'v1' });

        expect(client.indexFields.putIndexFields).toBeTypeOf('function');
    });

    it('shims the client for a script that declares nothing', () => {
        const client = clientFor({});

        expect(client.indexFields.putIndexFields).toBeTypeOf('function');
    });

    it('falls back to shims for an unrecognized declaration', () => {
        const client = clientFor({ clientCompatibility: 'V2' });

        expect(client.indexFields.putIndexFields).toBeTypeOf('function');
    });
});


describe('the v1 module shim', () => {
    it('exposes authorize alongside Authorize on the package export', () => {
        const clientLibrary = require('visualvault-api');

        applyModuleShims();

        expect(clientLibrary.authorize).toBe(clientLibrary.Authorize);
        expect(clientLibrary.default.authorize).toBe(clientLibrary.Authorize);
    });
});
