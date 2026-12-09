var Q = require('q');

// Methods the visualvault-api 2.x client renamed: old name -> current name, keyed by the manager that holds them.
var RENAMED_METHODS = {
    indexFields: {
        putIndexFields: 'addIndexFieldToFolder'
    }
};

// Methods that visualvault-api 2.x moved from an API object (docApi, objectsApi) down onto one of
// its sub-managers, keyed by API then sub-manager. A disabled API is null or carries no
// sub-managers, and so gets no aliases.
var MOVED_METHODS = {
    docApi: {
        documents: ['GetRevision', 'getDocumentOcrStatus', 'updateDocumentOcrStatus', 'search']
    },
    objectsApi: {
        models: ['getModels', 'getModelById'],
        objects: ['getObject', 'getObjectsByModelId', 'createObject', 'updateObject', 'deleteObject']
    }
};

var BUILDS_OWN_BODY = 'built';

// Methods that 1.2.0 resolved with the parsed response, keyed by where they live on the 2.x client.
// Each value is the index of the caller's body argument, or BUILDS_OWN_BODY for a method that always
// builds a body itself. 1.2.0 parsed the response only when the call sent a body; 2.x always resolves with text.
var PARSED_RESULT_METHODS = {
    scripts: { runWebService: 1, completeWorkflowWebService: BUILDS_OWN_BODY },
    email: { postEmails: 1 },
    forms: { postForms: 1, postFormRevision: 1, postFormRevisionByFormId: 1, setFieldImage: BUILDS_OWN_BODY },
    documents: {
        postDoc: 0,
        putDocumentIndexFields: 0,
        copyDocument: 1,
        moveDocument: 1,
        relateDocuments: BUILDS_OWN_BODY,
        updateDocumentExpiration: BUILDS_OWN_BODY
    },
    library: {
        postFolderByPath: 1,
        putFolder: 1,
        copyFolder: 1,
        moveFolder: 1,
        updateFolderIndexFieldOverrideSettings: BUILDS_OWN_BODY,
        putFolderSecurityMember: BUILDS_OWN_BODY
    },
    sites: { postSites: 1, putSites: 1, postGroups: 1, putGroups: 1, changeUserSite: BUILDS_OWN_BODY },
    users: { postUsers: 1, putUsers: 1, putUsersEndpoint: 1, resetPassword: BUILDS_OWN_BODY, updateUserId: BUILDS_OWN_BODY },
    customer: { createCustomerInvite: 0, assignUser: 1 },
    customerDatabase: { assignUser: 1 },
    securityMembers: { addSecurityMember: BUILDS_OWN_BODY, updateSecurityMember: BUILDS_OWN_BODY },
    'docApi.documents': { updateDocumentOcrStatus: 1, search: BUILDS_OWN_BODY },
    'formsApi.formInstances': { postForm: 1, postFormRevision: 1 },
    'objectsApi.objects': { getObjectsByModelId: 1, createObject: 1, updateObject: 2 },
    'studioApi.workflow': { triggerWorkflow: BUILDS_OWN_BODY, terminateWorkflow: BUILDS_OWN_BODY },
    'notificationsApi.users': { forceUIRefresh: BUILDS_OWN_BODY }
};

function isThenable(value) {
    return value !== null && typeof value === 'object' && typeof value.then === 'function';
}

function methodNamesOf(target) {
    var names = [];
    var level = target;

    while (level && level !== Object.prototype) {
        Object.getOwnPropertyNames(level).forEach(function (name) {
            if (name === 'constructor' || name.indexOf('_') === 0 || names.indexOf(name) > -1) {
                return;
            }

            var descriptor = Object.getOwnPropertyDescriptor(level, name);

            if (descriptor && typeof descriptor.value === 'function') {
                names.push(name);
            }
        });

        level = Object.getPrototypeOf(level);
    }

    return names;
}

function installAlias(target, name, source, sourceName) {
    target[name] = function () {
        return source[sourceName].apply(source, arguments);
    };
}

function wrapMethodsInQ(manager) {
    methodNamesOf(manager).forEach(function (name) {
        var method = manager[name];

        manager[name] = function () {
            var result = method.apply(this, arguments);

            return isThenable(result) ? Q(result) : result;
        };
    });
}

// Parses response text as JSON; text that does not parse, and any non-string, comes back unchanged,
// as with the `request` package under 1.2.0.
function parseResponseText(result) {
    if (typeof result !== 'string') {
        return result;
    }

    try {
        return JSON.parse(result);
    } catch (e) {
        return result;
    }
}

function parseResultsOfBodyCalls(client) {
    Object.keys(PARSED_RESULT_METHODS).forEach(function (path) {
        var manager = path.split('.').reduce(function (parent, name) {
            return parent ? parent[name] : parent;
        }, client);

        if (!manager) {
            return;
        }

        var bodyIndexes = PARSED_RESULT_METHODS[path];

        Object.keys(bodyIndexes).forEach(function (name) {
            var method = manager[name];
            var bodyIndex = bodyIndexes[name];

            if (typeof method !== 'function') {
                return;
            }

            manager[name] = function () {
                var result = method.apply(this, arguments);
                var sentBody = bodyIndex === BUILDS_OWN_BODY || arguments[bodyIndex];

                return sentBody && isThenable(result) ? result.then(parseResponseText) : result;
            };
        });
    });
}

function managersOf(client) {
    var managers = [];

    Object.keys(client).forEach(function (name) {
        if (name.indexOf('_') === 0 || name === 'yamlConfig') {
            return;
        }

        var manager = client[name];

        if (manager === null || typeof manager !== 'object') {
            return;
        }

        managers.push(manager);

        // docApi, formsApi, objectsApi, studioApi and notificationsApi hold their methods
        // one level further down, on sub-managers such as docApi.documents.
        Object.keys(manager).forEach(function (childName) {
            if (childName.indexOf('_') === 0) {
                return;
            }

            var child = manager[childName];

            if (child !== null && typeof child === 'object') {
                managers.push(child);
            }
        });
    });

    return managers;
}

function addRenamedAliases(client) {
    Object.keys(RENAMED_METHODS).forEach(function (managerName) {
        var manager = client[managerName];

        if (!manager) {
            return;
        }

        var aliases = RENAMED_METHODS[managerName];

        Object.keys(aliases).forEach(function (oldName) {
            installAlias(manager, oldName, manager, aliases[oldName]);
        });
    });
}

function copyReturnFieldOntoManager(client) {
    var forms = client.forms;

    if (!forms || typeof forms.returnField !== 'function') {
        return;
    }

    var returnField = forms.returnField;

    forms.returnField = function (id, name, value, isError, errorMessage) {
        var field = returnField.apply(this, arguments);

        this.id = id;
        this.name = name;
        this.value = value;
        this.isError = isError;
        this.errorMessage = errorMessage;

        return field;
    };
}

function addMovedAliases(client) {
    Object.keys(MOVED_METHODS).forEach(function (apiName) {
        var api = client[apiName];

        if (!api) {
            return;
        }

        var subManagers = MOVED_METHODS[apiName];

        Object.keys(subManagers).forEach(function (subManagerName) {
            var subManager = api[subManagerName];

            if (!subManager) {
                return;
            }

            subManagers[subManagerName].forEach(function (methodName) {
                installAlias(api, methodName, subManager, methodName);
            });
        });
    });
}

/**
 * Restores the behavior of the 1.2.0 client that older scripts rely on.
 *
 * Call it on an authenticated client before handing the client to a script. It aliases the names and
 * locations that 2.x renamed or moved, and makes every manager method return a Q promise, so `.fail()`,
 * `.fin()` and `.progress()` work; the returned promise is no longer `instanceof Promise`. The POST and
 * PUT calls that sent a JSON body resolve with the parsed object, as in 1.2.0; a response that is not
 * JSON stays text. A script that exports `clientCompatibility = 'v2'` gets the client with no shims
 * applied. Any other value, including none, applies them.
 * @param {object} client - An authenticated `VVClient`.
 * @param {object} [script] - The loaded script module, read for its `clientCompatibility` export.
 * @param {string} [scriptName] - Identifies the script in the log line that records v1 mode.
 * @returns {object} The same client, shimmed in place unless the script declared `v2`.
 */
function applyV1Shims(client, script, scriptName) {
    var declared = script && script.clientCompatibility;

    if (declared === 'v2') {
        return client;
    }

    // Before the Q wrap, so Q stays the outermost layer:
    // callers get a Q promise that resolves with the parsed object.
    parseResultsOfBodyCalls(client);
    managersOf(client).forEach(wrapMethodsInQ);
    addRenamedAliases(client);
    addMovedAliases(client);
    copyReturnFieldOntoManager(client);

    if (scriptName) {
        // Required lazily: loading the logger opens its file transports, which a unit test must not do.
        var logger = require('../log');

        if (declared && declared !== 'v1') {
            logger.info('Script ' + scriptName + ' declared an unknown clientCompatibility value; shims applied');
        }

        // Counting these lines is how the team knows when every script has been migrated and the
        // default can move to v2.
        logger.info('Script ' + scriptName + ' ran with v1 client compatibility shims');
    }

    return client;
}

/**
 * Adds the v1 `authorize` alias to the `visualvault-api` package export.
 *
 * Call it once at load. The package names the class `Authorize` on its root export and `authorize`
 * only on its default export; v1 scripts that require the package directly expect the lowercase name.
 * @returns {object} The package export.
 */
function applyModuleShims() {
    var clientLibrary = require('visualvault-api');

    if (typeof clientLibrary.authorize !== 'function') {
        Object.defineProperty(clientLibrary, 'authorize', {
            value: clientLibrary.Authorize,
            writable: true,
            configurable: true
        });
    }

    return clientLibrary;
}

exports.applyModuleShims = applyModuleShims;
exports.applyV1Shims = applyV1Shims;
