// v2 on-demand script (clientCompatibility = 'v2', async/await) that calls another script with
// scripts.runWebService and reports whether it got a Q promise, calls studioApi.microservices run and
// complete directly, then makes one studioApi.permissions call.
function markRan(name) {
    if (process.env.RT_MARKER_DIR) {
        require('fs').writeFileSync(require('path').join(process.env.RT_MARKER_DIR, name), 'ran');
    }
}

module.exports.clientCompatibility = 'v2';

{{GET_CREDENTIALS}}

module.exports.main = async function (ffCollection, vvClient, response) {
    markRan('{{MARKER}}');

    const steps = [];

    try {
        const redirected = vvClient.scripts.runWebService('CalledMicroservice', { calledBy: 'v2-microservice-caller' }, null);

        // A Q promise carries .fail; a v2 script gets the unshimmed native promise.
        steps.push({ step: 'runWebService', shimmed: typeof redirected.fail === 'function', response: JSON.parse(await redirected) });
        steps.push({ step: 'run', response: JSON.parse(await vvClient.studioApi.microservices.run('DirectMicroservice', { calledBy: 'v2-direct' })) });
        steps.push({ step: 'complete', response: JSON.parse(await vvClient.studioApi.microservices.complete('direct-complete-token', true, 'direct')) });

        await vvClient.studioApi.permissions.getUserFeatures({});
        steps.push({ step: 'permissions' });
    } catch (err) {
        steps.push({ step: 'fail', error: String(err) });
    }

    response.json(200, [{ name: 'steps', value: steps }]);
};
