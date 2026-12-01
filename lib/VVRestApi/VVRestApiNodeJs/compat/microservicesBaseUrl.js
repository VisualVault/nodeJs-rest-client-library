// Temporary: the base URL of the .NET StudioApi, used by `studioApi.microservices` only, while
// `studioApiUrl` names the Lambda StudioApi, which serves no Microservices routes. Once `studioApiUrl`
// names the .NET StudioApi, remove this module, its `configure` call in app.js, and its `applyTo` call
// in `prepareClient` (routes/runRequest.js).
var baseUrl = null;

/**
 * Sets the StudioApi host that `applyTo` gives every client.
 *
 * Call it once at startup with `STUDIOAPI_MICROSERVICES_URL`. Each call replaces the host set before.
 * @param {string|undefined} url - The .NET StudioApi base URL. Blank leaves `studioApi.microservices` on `studioApiUrl`.
 * @param {object} logger - Gets one `warn` call when `url` is blank.
 * @returns {void}
 */
function configure(url, logger) {
    baseUrl = url || null;

    if (!baseUrl) {
        logger.warn('STUDIOAPI_MICROSERVICES_URL is not set: studioApi.microservices uses studioApiUrl, which must name the .NET StudioApi for Microservice runs and Completions to work.');
    }
}

/**
 * Points `studioApi.microservices` of an authenticated client at the configured StudioApi host.
 *
 * Does nothing when no URL is configured or the client has no `studioApi`.
 * @param {object} client - An authenticated `VVClient`; modified in place.
 * @returns {void}
 */
function applyTo(client) {
    if (!baseUrl || !client.studioApi) {
        return;
    }

    client.studioApi.microservices.useBaseUrl(baseUrl);
}

exports.configure = configure;
exports.applyTo = applyTo;
