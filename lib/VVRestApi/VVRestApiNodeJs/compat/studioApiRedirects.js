/**
 * Rejects a redirected call on a client with no `studioApi` (VVCore reports StudioApi disabled for the database).
 *
 * Never falls back to VVCore: StudioApi dispatches every run on this server. VVCore has no Run with the ID
 * that `postCompletion` completes, and VVCore `/Scripts` would run the `runWebService` script outside
 * StudioApi's Run log and rules.
 * @param {string} methodName - The redirected method, named in the error message.
 * @returns {Promise<never>} Always rejected.
 */
function rejectWithoutStudioApi(methodName) {
    return Promise.reject(new Error('Unable to call ' + methodName + ': StudioApi is not enabled for this database, and this server sends ' + methodName + ' only to StudioApi.'));
}

/**
 * Redirects `scheduledProcess.postCompletion` and `scripts.runWebService` of an authenticated client to `studioApi.microservices`.
 *
 * `postCompletion` maps to `complete` and drops its `action` argument; `runWebService` maps to `run`.
 * Neither falls back to VVCore: each rejects when the client has no `studioApi`.
 * Call it before `applyV1Shims`, so the shims wrap the redirected methods in Q for v1 scripts.
 * @param {object} client - An authenticated `VVClient`; modified in place.
 * @returns {object} The same client.
 */
function applyStudioApiRedirects(client) {
    client.scheduledProcess.postCompletion = function (id, action, result, message) {
        if (!client.studioApi) {
            return rejectWithoutStudioApi('scheduledProcess.postCompletion');
        }

        return client.studioApi.microservices.complete(id, result, message);
    };

    client.scripts.runWebService = function (name, data, usId) {
        if (!client.studioApi) {
            return rejectWithoutStudioApi('scripts.runWebService');
        }

        return client.studioApi.microservices.run(name, data, usId);
    };

    return client;
}

exports.applyStudioApiRedirects = applyStudioApiRedirects;
