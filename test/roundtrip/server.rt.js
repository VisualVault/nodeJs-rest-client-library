// T1: round trip through the real Node script server and the real visualvault-api client, against
// the fake VV API and fake StudioApi. Covers the Pre-M1 story scenarios (ADO 30781) that do not need
// a deployed lab. Run: npm run test:roundtrip
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const h = require('./harness');

const FAKE_PORT = 3901;
const SERVER_PORT = 3900;
const UNSET_SERVER_PORT = 3902;
const fakeUrl = 'http://localhost:' + FAKE_PORT;
const nodeUrl = 'http://localhost:' + SERVER_PORT;
// The fake's .NET StudioApi host. The fake's /configuration/studioapi reports its /studio host (the Lambda StudioApi) as studioApiUrl.
const studioNetUrl = fakeUrl + '/studio-net';
const MISSING_URL_WARNING = 'STUDIOAPI_MICROSERVICES_URL is not set';
const appJs = path.join(h.repoRoot, 'lib', 'VVRestApi', 'VVRestApiNodeJs', 'app.js');

const scriptCreds = {
    customerAlias: 'rt-customer',
    databaseAlias: 'rt-database',
    userId: 'script-user',
    password: 'script-password',
    clientId: 'script-client',
    clientSecret: 'script-secret'
};

const RUN_AS_KEY = 'runas-key-id-7f3a';
const RUN_AS_SECRET = 'runas-secret-9c41e2';

const runContext = {
    version: 1,
    secrets: { clientId: RUN_AS_KEY, clientSecret: RUN_AS_SECRET, customerAlias: 'rt-customer', databaseAlias: 'rt-database' }
};

const placeholders = {
    CUSTOMER_ALIAS: scriptCreds.customerAlias,
    DATABASE_ALIAS: scriptCreds.databaseAlias,
    SCRIPT_USER: scriptCreds.userId,
    SCRIPT_PASSWORD: scriptCreds.password,
    SCRIPT_CLIENT_ID: scriptCreds.clientId,
    SCRIPT_CLIENT_SECRET: scriptCreds.clientSecret,
    RUN_SECONDS: 0
};

let fake;
let server;
let logDir;
let markerDir;
let markerCount = 0;
const vv = h.fakeClient(fakeUrl);

function script(name, extra) {
    const marker = name + '-' + (++markerCount);
    const text = h.renderScript(name, Object.assign({ MARKER: marker, GET_CREDENTIALS: '' }, placeholders, extra || {}));

    return { text: text, ran: () => fs.existsSync(path.join(markerDir, marker)) };
}

function withCredentials() {
    return { GET_CREDENTIALS: h.getCredentialsExport(scriptCreds) };
}

const passwordLogins = (calls) => calls.filter((c) => c.kind === 'oauth' && c.grant === 'password').map((c) => c.username);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
    logDir = h.makeTempDir('rt-log-');
    markerDir = h.makeTempDir('rt-marker-');
    fake = await h.startFakeVv(FAKE_PORT);
    server = await h.startServer(appJs, SERVER_PORT, logDir, markerDir, { STUDIOAPI_MICROSERVICES_URL: studioNetUrl });
});

afterAll(async () => {
    await server?.stop();
    await fake?.stop();
});

beforeEach(async () => {
    await vv.reset();
});

describe('legacy parity', () => {
    it('runs a legacy scheduled script and redirects its postCompletion to the .NET StudioApi', async () => {
        const s = script('legacy-scheduled');
        const res = await h.postScheduledMultipart(nodeUrl, 'rtLegacySched', { script: s.text, baseUrl: fakeUrl, token: 'legacy-token-1' });

        expect(res.body).toEqual({ message: 'legacy scheduled script started' });
        expect(res.headers['vv-identity-source']).toBe('script-credentials');

        const [completion] = await vv.waitFor((c) => c.kind === 'studioapi-completion');

        expect(completion).toMatchObject({ base: '/studio-net', runToken: 'legacy-token-1', tokenKind: 'jwt' });
        expect(completion.query).toEqual({ action: 'complete', result: 'true', message: 'legacy scheduled done' });
        expect((await vv.calls()).some((c) => c.kind === 'vvcore-completion')).toBe(false);
        expect(passwordLogins(await vv.calls())).toEqual(['script-user']);
    });

    it('runs a legacy on-demand script with v1 calls through the shims', async () => {
        const s = script('legacy-ondemand');
        const res = await h.postKeyValueJson(nodeUrl, 'scripts', 'rtLegacyOnDemand', {
            script: s.text,
            baseUrl: fakeUrl,
            fields: [{ name: 'Name', value: 'Alice' }]
        });

        expect(res.headers['vv-identity-source']).toBe('script-credentials');
        expect(res.body).toEqual([{
            name: 'steps',
            value: [
                { step: 'field', value: 'Alice' },
                { step: 'returnField', managerId: 'f1', managerName: 'Field One' },
                { step: 'getUser', status: 200 },
                { step: 'putIndexFields', status: 200 }
            ]
        }]);

        const calls = await vv.calls();

        expect(calls.some((c) => c.kind === 'vv-api' && c.method === 'PUT' && /indexfields\/index-field-1\/folders\/folder-1/i.test(c.path))).toBe(true);
    });
});

describe('scripts that load server modules', () => {
    it('runs a legacy script that requires ../VVRestApi and completes to StudioApi', async () => {
        const s = script('legacy-embedded-require');
        const res = await h.postScheduledMultipart(nodeUrl, 'rtEmbeddedRequire', { script: s.text, baseUrl: fakeUrl, token: 'embedded-token' });

        expect(res.body).toEqual({ message: 'embedded require loaded', authorize: 'function', vvClient: 'function', formFieldCollection: 'function' });
        await vv.waitFor((c) => c.kind === 'studioapi-completion' && c.runToken === 'embedded-token');
    });

    it.each([
        ['scripts', (fields) => h.postKeyValueJson(nodeUrl, 'scripts', 'rtUnloadable', fields)],
        ['scheduledscripts', (fields) => h.postScheduledMultipart(nodeUrl, 'rtUnloadableSched', fields)]
    ])('/%s answers 500 for a script that cannot load, and the server keeps running', async (route, post) => {
        const res = await post({ script: 'require("../NoSuchServerModule");\nexports.main = function () {};', baseUrl: fakeUrl, token: 't' });

        expect(res.body.code).toBe(500);
        expect(res.body.error).toMatch(/^Unable to load script: Cannot find module/);
        expect(server.child.exitCode).toBeNull();
        expect((await fetch(nodeUrl + '/')).status).toBe(200);
    });
});

const callsToVvCoreScripts = (calls) => calls.filter((c) => c.kind === 'vv-api' && /\/scripts$/i.test(c.path));

describe('StudioApi redirects', () => {
    it.each([
        ['multipart', (fields) => h.postScheduledMultipart(nodeUrl, 'rtBodyMultipart', fields)],
        ['Key/Value JSON', (fields) => h.postKeyValueJson(nodeUrl, 'scheduledscripts', 'rtBodyKeyValue', fields)],
        ['object JSON', (fields) => h.postObjectJson(nodeUrl, 'scheduledscripts', 'rtBodyObject', fields)]
    ])('redirect the postCompletion of a script that declares v2, with runContext read from a %s body', async (label, post) => {
        const s = script('v2-scheduled');
        const res = await post({ script: s.text, baseUrl: fakeUrl, token: 'body-' + label, runContext: runContext });

        expect(res.headers['vv-identity-source']).toBe('run-as-user');

        const [completion] = await vv.waitFor((c) => c.kind === 'studioapi-completion');

        expect(completion).toMatchObject({ base: '/studio-net', runToken: 'body-' + label });
        expect(passwordLogins(await vv.calls())).toEqual([RUN_AS_KEY]);
        expect((await vv.calls()).some((c) => c.kind === 'vvcore-completion')).toBe(false);
    });

    it('redirect runWebService to the .NET StudioApi, and leave workflow calls on studioApiUrl', async () => {
        const s = script('legacy-microservice-caller', { CALLED_NAME: 'CalledMicroservice' });
        const res = await h.postKeyValueJson(nodeUrl, 'scripts', 'rtCaller', { script: s.text, baseUrl: fakeUrl });

        expect(res.body).toEqual([{
            name: 'steps',
            value: [
                { step: 'runWebService', response: { meta: { status: 200 }, data: [{ name: 'ranMicroservice', value: 'CalledMicroservice' }] } },
                { step: 'workflow' }
            ]
        }]);

        const calls = await vv.calls();
        const [run] = calls.filter((c) => c.kind === 'studioapi-run');

        expect(run).toMatchObject({ base: '/studio-net', name: 'CalledMicroservice', usId: 'user-7', body: { calledBy: 'legacy-microservice-caller' } });
        expect(calls.filter((c) => c.kind === 'studioapi-other').map((c) => c.base)).toEqual(['/studio']);
        expect(callsToVvCoreScripts(calls)).toEqual([]);
    });

    it('redirect runWebService of a script that declares v2, and send direct microservices calls to the .NET StudioApi', async () => {
        const s = script('v2-microservice-caller', withCredentials());
        const res = await h.postKeyValueJson(nodeUrl, 'scripts', 'rtV2Caller', { script: s.text, baseUrl: fakeUrl });

        expect(res.body).toEqual([{
            name: 'steps',
            value: [
                { step: 'runWebService', shimmed: false, response: { meta: { status: 200 }, data: [{ name: 'ranMicroservice', value: 'CalledMicroservice' }] } },
                { step: 'run', response: { meta: { status: 200 }, data: [{ name: 'ranMicroservice', value: 'DirectMicroservice' }] } },
                { step: 'complete', response: { meta: { status: 200 }, data: { runToken: 'direct-complete-token' } } },
                { step: 'permissions' }
            ]
        }]);

        const calls = await vv.calls();

        expect(calls.filter((c) => c.kind === 'studioapi-run' || c.kind === 'studioapi-completion').map((c) => c.base)).toEqual(['/studio-net', '/studio-net', '/studio-net']);
        // Only studioApi.microservices moves to the .NET host; studioApi.permissions keeps studioApiUrl.
        expect(calls.filter((c) => c.kind === 'studioapi-other').map((c) => c.base)).toEqual(['/studio']);
        expect(callsToVvCoreScripts(calls)).toEqual([]);
    });

    it('give runWebService the StudioApi not-found answer and never call VVCore /Scripts', async () => {
        const s = script('legacy-microservice-caller', { CALLED_NAME: 'MissingMicroservice' });
        const res = await h.postKeyValueJson(nodeUrl, 'scripts', 'rtCallerMissing', { script: s.text, baseUrl: fakeUrl });

        expect(res.body[0].value).toEqual([{ step: 'fail', error: expect.stringContaining('microservice-not-found') }]);
        expect(callsToVvCoreScripts(await vv.calls())).toEqual([]);
    });

    it('reject runWebService and never call VVCore when the database has no StudioApi', async () => {
        await vv.configure({ studioApiEnabled: false });

        const s = script('legacy-microservice-caller', { CALLED_NAME: 'CalledMicroservice' });
        const res = await h.postKeyValueJson(nodeUrl, 'scripts', 'rtCallerNoStudio', { script: s.text, baseUrl: fakeUrl });

        expect(res.body[0].value).toEqual([{ step: 'fail', error: expect.stringContaining('StudioApi is not enabled') }]);

        const calls = await vv.calls();

        expect(callsToVvCoreScripts(calls)).toEqual([]);
        expect(calls.some((c) => c.kind === 'studioapi-run')).toBe(false);
    });

    it('reject postCompletion and never call VVCore when the database has no StudioApi', async () => {
        await vv.configure({ studioApiEnabled: false });

        const s = script('legacy-scheduled');

        const failure = /legacy scheduled completion failed: Error: .*StudioApi is not enabled/;
        const outputBefore = server.output().length;

        await h.postScheduledMultipart(nodeUrl, 'rtNoStudio', { script: s.text, baseUrl: fakeUrl, token: 'run-token-2' });
        await expect.poll(() => server.output().slice(outputBefore), { timeout: 10000 }).toMatch(failure);

        const calls = await vv.calls();

        expect(calls.some((c) => c.kind === 'vvcore-completion' || c.kind === 'studioapi-completion')).toBe(false);
    });
});

describe('STUDIOAPI_MICROSERVICES_URL', () => {
    it('logs no warning at startup when it is set', () => {
        expect(server.output()).not.toContain(MISSING_URL_WARNING);
    });

    it('logs a warning at startup when it is not set, and Completions go to studioApiUrl', async () => {
        const unset = await h.startServer(appJs, UNSET_SERVER_PORT, h.makeTempDir('rt-log-unset-'), markerDir, { STUDIOAPI_MICROSERVICES_URL: '' });

        try {
            expect(unset.output()).toContain(MISSING_URL_WARNING);

            const s = script('legacy-scheduled');

            await h.postScheduledMultipart('http://localhost:' + UNSET_SERVER_PORT, 'rtUnsetUrl', { script: s.text, baseUrl: fakeUrl, token: 'unset-url-token' });

            const [completion] = await vv.waitFor((c) => c.kind === 'studioapi-completion');

            expect(completion).toMatchObject({ base: '/studio', runToken: 'unset-url-token' });
        } finally {
            await unset.stop();
        }
    });
});

describe('Run-as identity', () => {
    it.each([
        ['scripts', true, true, 'script-credentials', 'script-user'],
        ['scripts', false, true, 'run-as-user', RUN_AS_KEY],
        ['scripts', true, false, 'script-credentials', 'script-user'],
        ['scheduledscripts', true, true, 'script-credentials', 'script-user'],
        ['scheduledscripts', false, true, 'run-as-user', RUN_AS_KEY]
    ])('/%s, getCredentials=%s, secrets=%s -> %s', async (route, hasCredentials, hasSecrets, header, username) => {
        const name = route === 'scripts' ? 'v2-ondemand' : 'v2-scheduled';
        const s = script(name, hasCredentials ? withCredentials() : {});
        const fields = { script: s.text, baseUrl: fakeUrl, token: 'identity-token', fields: [{ name: 'Name', value: 'Bob' }] };

        if (hasSecrets) {
            fields.runContext = runContext;
        }

        const res = await h.postKeyValueJson(nodeUrl, route, 'rtIdentity' + route, fields);

        expect(res.headers['vv-identity-source']).toBe(header);
        expect(passwordLogins(await vv.calls())).toEqual([username]);
        expect(s.ran()).toBe(true);

        if (route === 'scripts') {
            expect(res.body).toEqual([
                { name: 'status', value: 200 },
                { name: 'nativePromise', value: true },
                { name: 'echo', value: 'Bob' }
            ]);
        }
    });

    it.each(['scripts', 'scheduledscripts'])('/%s answers identity-missing and never calls main()', async (route) => {
        const s = script('no-identity');
        const res = await h.postKeyValueJson(nodeUrl, route, 'rtNoIdentity' + route, { script: s.text, baseUrl: fakeUrl, token: 't' });

        expect(res.body).toMatchObject({ code: 400, error: 'identity-missing' });
        expect(res.headers['vv-identity-source']).toBe('unresolved');
        expect(res.headers['vv-run-error']).toBe('identity-missing');
        expect(s.ran()).toBe(false);
        expect((await vv.calls()).some((c) => c.kind === 'oauth')).toBe(false);
    });

    it('keeps a Run-as session working past token expiry and still sends its Completion', async () => {
        // Tokens that expire 35 s after issue: the client refreshes inside 30 s of expiry, so a
        // 12-second run crosses the refresh point several times. Stands in for the 20-minute token.
        await vv.configure({ accessTokenLifetime: 35, jwtLifetime: 35 });

        const s = script('v2-scheduled', { RUN_SECONDS: 12 });
        const res = await h.postScheduledMultipart(nodeUrl, 'rtLongRun', {
            script: s.text, baseUrl: fakeUrl, token: 'long-run-token', runContext: runContext
        });

        expect(res.headers['vv-identity-source']).toBe('run-as-user');

        const [completion] = await vv.waitFor((c) => c.kind === 'studioapi-completion', 30000);
        const calls = await vv.calls();

        expect(completion.query.result).toBe('true');
        expect(completion.query.message).toMatch(/failures=0$/);
        expect(calls.some((c) => c.kind === 'vv-api-unauthorized')).toBe(false);
        // The client refreshes its session through users/getjwt: one call at login, one per refresh.
        expect(calls.filter((c) => c.kind === 'getjwt').length).toBeGreaterThan(1);
    }, 60000);
});

describe('server log', () => {
    it('holds no part of runContext after every run above', async () => {
        await sleep(500);

        const everything = server.output() + '\n' + h.readLogFiles(logDir);

        expect(everything).not.toContain(RUN_AS_SECRET);
        expect(everything).not.toContain(RUN_AS_KEY);
        expect(everything).not.toContain('"secrets"');
    });
});
