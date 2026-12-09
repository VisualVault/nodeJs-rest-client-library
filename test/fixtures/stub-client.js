// Stands in for the `visualvault-api` package in the route tests. The routes log in before they
// call a script, and a test must not reach the network to see which identity they logged in with.
// `installedInto` replaces the package in the module cache; the login it records is what the test
// asserts on.
var logins = [];

// A client secret the stub refuses. The rejection message contains "Authorization", which the scripts
// route reads as a refused login.
var REFUSED_SECRET = 'refused-secret';

function Authorize() { }

Authorize.prototype.getVaultApi = function (clientId, clientSecret, userId, password, audience, baseUrl, customerAlias, databaseAlias) {
    logins.push({
        clientId: clientId,
        clientSecret: clientSecret,
        userId: userId,
        password: password,
        audience: audience,
        baseUrl: baseUrl,
        customerAlias: customerAlias,
        databaseAlias: databaseAlias
    });

    if (clientSecret === REFUSED_SECRET) {
        return Promise.reject(new Error('Authorization has been denied for this request.'));
    }

    // The managers the routes change before they call main(), on a client whose database has no StudioApi.
    return Promise.resolve({ scripts: {}, scheduledProcess: {}, studioApi: null });
};

function FormFieldCollection(fields) {
    this.fields = fields;
}

var packageExport = {
    Authorize: Authorize,
    default: {
        authorize: Authorize,
        forms: { formFieldCollection: FormFieldCollection }
    }
};

/**
 * Puts this stub in the module cache under the real package's path.
 *
 * Call it before the routes are required: they resolve the client once, at load.
 * @param {object} moduleCache - `require.cache`.
 * @param {string} resolvedPath - What `require.resolve('visualvault-api')` returns.
 * @returns {void}
 */
function installedInto(moduleCache, resolvedPath) {
    moduleCache[resolvedPath] = {
        id: resolvedPath,
        filename: resolvedPath,
        loaded: true,
        exports: packageExport
    };
}

exports.REFUSED_SECRET = REFUSED_SECRET;
exports.installedInto = installedInto;
exports.logins = logins;
