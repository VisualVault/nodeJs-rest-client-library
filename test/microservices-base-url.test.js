import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const microservicesBaseUrl = require('../lib/VVRestApi/VVRestApiNodeJs/compat/microservicesBaseUrl');

function clientWithStudioApi() {
    const baseUrls = [];

    return {
        baseUrls,
        studioApi: { microservices: { useBaseUrl: (url) => baseUrls.push(url) } }
    };
}

function recordingLogger() {
    const warnings = [];

    return { warnings, warn: (message) => warnings.push(message) };
}

describe('the Microservices base URL', () => {
    it('points studioApi.microservices of each client at the configured URL', () => {
        const client = clientWithStudioApi();

        microservicesBaseUrl.configure('https://studioapi-net.example.com', recordingLogger());
        microservicesBaseUrl.applyTo(client);

        expect(client.baseUrls).toEqual(['https://studioapi-net.example.com']);
    });

    it.each([undefined, ''])('warns at configure and leaves studioApiUrl in use when the URL is %j', (url) => {
        const client = clientWithStudioApi();
        const logger = recordingLogger();

        microservicesBaseUrl.configure(url, logger);
        microservicesBaseUrl.applyTo(client);

        expect(logger.warnings).toEqual([expect.stringContaining('STUDIOAPI_MICROSERVICES_URL is not set')]);
        expect(client.baseUrls).toEqual([]);
    });

    it('leaves a client with no StudioApi as it is', () => {
        microservicesBaseUrl.configure('https://studioapi-net.example.com', recordingLogger());

        const client = { studioApi: null };

        microservicesBaseUrl.applyTo(client);

        expect(client).toEqual({ studioApi: null });
    });
});
