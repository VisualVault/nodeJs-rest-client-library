import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

describe('the script server client library', () => {
    // The routes call the lowercase namespace (authorize, vvClient, forms), which the
    // package exposes on its default export; the root export holds classes instead.
    it('comes from the visualvault-api package', () => {
        const client = require('visualvault-api').default;

        expect(client.authorize).toBeTypeOf('function');
        expect(client.forms.formFieldCollection).toBeTypeOf('function');
    });

    // compat/studioApiRedirects.js and compat/microservicesBaseUrl.js call these methods on the client,
    // so a rename in the package fails here rather than part-way through a script run.
    it('gives a StudioApi-enabled client a microservices manager', async () => {
        const client = {
            configuration: {
                getStudioApiConfig: async () => JSON.stringify({ data: { isEnabled: true, studioApiUrl: 'https://studio.example.com' } })
            }
        };
        const jwtSession = { tokenType: 'jwt', createCopy: () => ({ tokenType: 'jwt' }) };

        await require('visualvault-api').VVClient.prototype.createStudioApi.call(client, jwtSession);

        expect(client.studioApi.microservices.run).toBeTypeOf('function');
        expect(client.studioApi.microservices.complete).toBeTypeOf('function');
        expect(client.studioApi.microservices.useBaseUrl).toBeTypeOf('function');
    });
});
