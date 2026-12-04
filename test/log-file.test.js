import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const log = fileURLToPath(new URL('../lib/VVRestApi/VVRestApiNodeJs/log.js', import.meta.url));

/**
 * Logs one line through the server's logger in a new process, run in a folder of its own.
 * @param {object} env - Environment variables to set for the process; an undefined value unsets one.
 * @returns {string[]} The names of the files in that folder afterward.
 */
function logOneLine(env) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-log-'));
    const processEnv = Object.assign({}, process.env, env);

    Object.keys(processEnv).filter((name) => processEnv[name] === undefined).forEach((name) => delete processEnv[name]);

    const run = spawnSync(process.execPath, ['-e', 'require(' + JSON.stringify(log) + ').info("one line")'], {
        cwd: cwd,
        env: processEnv,
        encoding: 'utf8'
    });

    expect(run.status).toBe(0);

    return fs.readdirSync(cwd);
}

describe('the server logger', () => {
    it('writes a log file named for the host to the working directory by default', () => {
        expect(logOneLine({ LOG_TO_FILE: undefined })).toEqual(['nodejs-' + os.hostname().toLowerCase() + '-info.log']);
    });

    it('writes no log file when LOG_TO_FILE is false', () => {
        expect(logOneLine({ LOG_TO_FILE: 'false' })).toEqual([]);
    });
});
