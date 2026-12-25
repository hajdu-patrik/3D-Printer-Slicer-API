/**
 * Shared hardening for child processes that handle untrusted model files.
 */

const fs = require('node:fs');

/** Variables a converter/slicer needs. Everything else (notably ADMIN_API_KEY) stays in this process. */
const CHILD_ENV_ALLOWLIST = Object.freeze([
    'PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'TEMP', 'TMP', 'LD_LIBRARY_PATH', 'VIRTUAL_ENV',
    'PYTHONUNBUFFERED', 'PYTHONDONTWRITEBYTECODE', 'SYSTEMROOT', 'SystemRoot', 'USERPROFILE'
]);

/** Children are preferred OOM victims, so a memory-hungry model cannot take the API down with it. */
const CHILD_OOM_SCORE_ADJ = '700';

/**
 * Build the environment passed to child processes.
 * @param {NodeJS.ProcessEnv} [source] Source environment.
 * @returns {Record<string, string>} Allowlisted variables only.
 */
function buildChildEnv(source = process.env) {
    const env = {};
    for (const name of CHILD_ENV_ALLOWLIST) {
        if (source[name] !== undefined) env[name] = source[name];
    }
    return env;
}

/**
 * Make a child the preferred OOM-killer victim (Linux only, best effort).
 * @param {number | undefined} pid Child process id.
 * @returns {void}
 */
function preferAsOomVictim(pid) {
    if (process.platform !== 'linux' || !pid) return;
    try {
        fs.writeFileSync(`/proc/${pid}/oom_score_adj`, CHILD_OOM_SCORE_ADJ);
    } catch {
        // The child may already have exited.
    }
}

module.exports = { buildChildEnv, preferAsOomVictim };
