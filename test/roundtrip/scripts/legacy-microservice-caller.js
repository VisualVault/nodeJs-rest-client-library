// Legacy (v1 client) on-demand script that calls another script with scripts.runWebService, then
// makes one studioApi.workflow call. Q chain with .fail and .fin, as v1 scripts write it.
function markRan(name) {
    if (process.env.RT_MARKER_DIR) {
        require('fs').writeFileSync(require('path').join(process.env.RT_MARKER_DIR, name), 'ran');
    }
}

module.exports.getCredentials = function () {
    var options = {};
    options.customerAlias = '{{CUSTOMER_ALIAS}}';
    options.databaseAlias = '{{DATABASE_ALIAS}}';
    options.userId = '{{SCRIPT_USER}}';
    options.password = '{{SCRIPT_PASSWORD}}';
    options.clientId = '{{SCRIPT_CLIENT_ID}}';
    options.clientSecret = '{{SCRIPT_CLIENT_SECRET}}';
    return options;
};

module.exports.main = function (ffCollection, vvClient, response) {
    markRan('{{MARKER}}');

    var steps = [];

    vvClient.scripts.runWebService('{{CALLED_NAME}}', { calledBy: 'legacy-microservice-caller' }, 'user-7')
        .then(function (resp) {
            steps.push({ step: 'runWebService', response: JSON.parse(resp) });

            return vvClient.studioApi.workflow.getWorkflow('workflow-1');
        })
        .then(function () {
            steps.push({ step: 'workflow' });
        })
        .fail(function (err) {
            steps.push({ step: 'fail', error: String(err) });
        })
        .fin(function () {
            response.json(200, [{ name: 'steps', value: steps }]);
        })
        .done();
};
