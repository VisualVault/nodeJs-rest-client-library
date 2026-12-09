var compat = require('../compat/v1Shims');
var clientLibrary = compat.applyModuleShims().default;
var logger = require('../log');
var runRequest = require('./runRequest');

var VVScriptFilePath = require('path').dirname(require.main.filename) + '/files/';
var VVScriptFileRequirePath = require('path').dirname(require.main.filename) + '/files/';

/**
 * Answers a scheduled run whose login was refused or whose `main()` threw.
 *
 * Both answer the legacy body, a 401 "Unable to acquire access token"; the `vv-run-error` header tells them apart.
 * A throw after the script's early response only logs the error: the run has its answer.
 * @param {object} res - The response for the script run.
 * @param {object} meta - The route's response envelope; this call fills in its error fields.
 * @param {boolean} loggedIn - True when the login succeeded, so the error came from the script.
 * @param {Error} error - The rejection from the login or from `main()`; its message is logged.
 * @returns {void}
 */
function answerLoginOrScriptFailure(res, meta, loggedIn, error) {
    if (res.headersSent) {
        logger.error("Error thrown by the scheduledScript's Main method after its response. " + error.message);

        return;
    }

    if (loggedIn) {
        logger.error("Error thrown by the scheduledScript's Main method. http 401 response returned. " + error.message);
    } else {
        logger.error("Error response from vvAuthorize.getVaultApi. http 401 response returned. " + error.message);
    }

    meta.code = 401;
    meta.error = "Unable to acquire access token";
    runRequest.answerRouteFailure(res, meta, loggedIn ? runRequest.RUN_ERROR.scriptError : runRequest.RUN_ERROR.loginFailed);
}

exports.processRequest = function (req, res) {
    logger.info('Call from VisualVault to scheduledscripts');

    var fs = require('fs');
    var Q = require('q');
    var meta = { code: 200, error: '' };
    var attemptCount = 0;

    var script = null;
    var scriptName = null;
    var baseUrl = null;
    var token = null;

    var runFields = runRequest.readRunFields(req.body);

    if (req.body instanceof Array) {
        for (var x = 0; x < req.body.length; x++) {
            var key = req.body[x].Key;
            var value = req.body[x].Value;

            if (key == "script") {
                //retrieve script from form encoded post
                script = value;
            } else if (key == "baseUrl") {
                //retrieve baseUrl from form encoded post
                baseUrl = value;
            } else if (key == "token") {
                //retrieve token from form encoded post
                token = value;
            }
        }
    } else if (typeof (req.body.script) != 'undefined' && typeof (req.body.baseUrl) != 'undefined') {
        //retrieve script from form encoded post
        script = req.body.script;

        //retrieve baseUrl from form encoded post
        baseUrl = req.body.baseUrl;

        //retrieve token from form encoded post
        token = req.body.token;
    } else if (typeof (req.query.name) != 'undefined') {
        //retrieve script name from query string
        scriptName = req.query.name;

        if (typeof (req.query.baseUrl) != 'undefined') {
            //retrieve baseUrl from query string
            baseUrl = req.query.baseUrl;
        }

        //retrieve token from form encoded post
        //token = req.query.token;
    } else {
        console.log('Error, body of request did not contain key/value pairs for script and baseurl');
        logger.error("Error, body of request did not contain key/value pairs for baseurl. http 400 response returned.");
        meta.code = 400;
        meta.error = "Error, body of request did not contain key/value pairs for script and baseurl";
        res.json(200, meta);
    }

    if (script === null && scriptName === null) {
        console.log('Error, body of request did not contain key/value pairs for script');
        logger.error("Error, body of request did not contain key/value pairs for script. http 400 response returned.");

        meta.code = 400;
        meta.error = "Error, body of request did not contain key/value pairs for script";
        res.json(200, meta);
    }

    if (baseUrl === null && scriptName === null) {
        console.log('Error, body of request did not contain key/value pairs for baseurl');
        logger.error("Error, body of request did not contain key/value pairs for baseurl. http 400 response returned.");
        meta.code = 400;
        meta.error = "Error, body of request did not contain key/value pairs for baseurl";
        res.json(200, meta);
    }


    if (typeof req.query.id === 'string') {
        var fileId = req.query.id;

        //todo: need config parameter for this path location 
        console.log('attempting to write script to ' + VVScriptFilePath + fileId + ".js");

        //todo: need config parameter for this path location 
        fs.writeFile(VVScriptFilePath + fileId + ".js", script, function (err) {
            if (err) {

                logger.info("Error, unable to write script file: " + err);

                console.log('Error, unable to write script file: ' + err);

                meta.code = 500;
                meta.error = "File System error, unable to write script file.";
                logger.error("File System error, unable to write script file. http 500 response returned.");
                res.json(200, meta);
            } else {
                console.log("loading scheduledScript script file");

                try {
                    for (var p in require.cache) {
                        if (p.indexOf(fileId) > -1) {
                            logger.info("deleting cached scheduledScript script file: " + p);
                            delete require.cache[p];
                        }
                    }
                } catch (ex) {
                    logger.error("error loading scheduledScript script file " + ex);
                }

                logger.info("Loading scheduledScript script file");

                //load the script file we just saved to the filesystem
                var scheduledScript = runRequest.loadScript(VVScriptFileRequirePath + fileId, res, meta, baseUrl);

                // YOU CAN SWAP OUT YOUR SCRIPT HERE IF YOU WANT TO TEST
                //var scheduledScript = require("../test.js");

                if (!scheduledScript) {
                    return;
                }

                var identity = runRequest.resolveIdentity(scheduledScript, runFields.runContext);

                if (!identity.source) {
                    runRequest.rejectMissingIdentity(res, meta);

                    return;
                }

                var params = identity.params;

                //add baseUrl to parameters for vvClient
                if (!params.baseUrl) {
                    params.baseUrl = baseUrl;
                }

                runRequest.acknowledgeIdentitySource(res, identity.source);

                logger.info("calling vvAuthorize.getVaultApi");

                var vvAuthorize = new clientLibrary.authorize();
                var loggedIn = false;

                //making call to vvClient to get access token
                Q
                    .when(
                        vvAuthorize.getVaultApi(params.clientId, params.clientSecret, params.userId, params.password, params.audience, params.baseUrl, params.customerAlias, params.databaseAlias)
                    )
                    .then(function (result) {
                        loggedIn = true;

                        logger.info("Calling the scheduledScript's Main method");

                        runRequest.prepareClient(result, scheduledScript, fileId);

                        scheduledScript.main(result, res, token);
                    })
                    .fail(function (error) {
                        answerLoginOrScriptFailure(res, meta, loggedIn, error);
                    });
            }
        });
    } else if (typeof scriptName === 'string') {
        try {

            logger.info("Loading scheduled script file requested by query string: " + scriptName + ".js");

            runRequest.acknowledgeIdentitySource(res, runRequest.IDENTITY_UNRESOLVED);

            //load the requested script file
            var scheduledScript = require("../../../../scripts/server-scripts/scheduled/" + scriptName + ".js");

            var identity = runRequest.resolveIdentity(scheduledScript, runFields.runContext);

            if (!identity.source) {
                runRequest.rejectMissingIdentity(res, meta);

                return;
            }

            var params = identity.params;

            //add baseUrl to parameters for vvClient
            if (!params.baseUrl) {
                params.baseUrl = baseUrl;
            }

            runRequest.acknowledgeIdentitySource(res, identity.source);

            var vvAuthorize = new clientLibrary.authorize();
            var loggedIn = false;

            //making call to vvClient to get access token
            Q
                .when(
                    vvAuthorize.getVaultApi(params.clientId, params.clientSecret, params.userId, params.password, params.audience, params.baseUrl, params.customerAlias, params.databaseAlias)
                )
                .then(function (result) {
                    loggedIn = true;

                    logger.info("Calling the scheduledScript's Main method");

                    runRequest.prepareClient(result, scheduledScript, scriptName);

                    scheduledScript.main(result, res, token);
                })
                .fail(function (error) {
                    answerLoginOrScriptFailure(res, meta, loggedIn, error);
                });
        } catch (ex) {
            logger.error("http 500: Error Loading scheduled script file requested by query string: " + scriptName + ".js. http 500 response returned. " + ex);

            meta.code = 500;
            meta.error = "Unable to Load scheduled script file requested by query string: " + scriptName + ".js";
            runRequest.answerRouteFailure(res, meta, runRequest.RUN_ERROR.loadFailed, 500);
        }

    } else {
        meta.code = 400;
        meta.error = "Script file Id not specified";
        res.json(200, meta);
    }
};


