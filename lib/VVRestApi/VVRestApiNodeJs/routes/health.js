var version = require('../../../../package.json').version;

/**
 * Answers the health check with `{ Status: 'Healthy', Version, BuildNumber }`.
 *
 * Needs no auth and checks no dependencies: load balancers and container probes call it.
 * `Version` comes from package.json. `BuildNumber` is the `build` environment variable, or "unknown"
 * when it is unset; the Dockerfile sets `build` from the BUILD_NUMBER build argument.
 */
exports.check = function (req, res) {
    res.json({ Status: 'Healthy', Version: version, BuildNumber: process.env.build || 'unknown' });
};
