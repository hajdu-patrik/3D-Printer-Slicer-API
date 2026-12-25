/**
 * Child process execution helper for the slicer binaries.
 */

const { execFile } = require('node:child_process');
const { DEFAULTS } = require('../../config/constants');
const { buildChildEnv, preferAsOomVictim } = require('../../utils/child-process');
const { parsePositiveInt } = require('../../utils/env');

const DEBUG_COMMAND_LOGS = process.env.DEBUG_COMMAND_LOGS === 'true';
const MAX_LOG_OUTPUT = DEFAULTS.MAX_LOG_OUTPUT;
const MAX_COMMAND_OUTPUT_BYTES = 10 * 1024 * 1024;
const COMMAND_TIMEOUT_MS = parsePositiveInt(process.env.SLICE_COMMAND_TIMEOUT_MS, DEFAULTS.SLICE_COMMAND_TIMEOUT_MS);

/**
 * Truncate command output for safe/compact logging.
 * @param {string} text Command output text.
 * @returns {string} Original or truncated text.
 */
function truncateLogOutput(text) {
    if (!text || text.length <= MAX_LOG_OUTPUT) return text;
    return `${text.slice(0, MAX_LOG_OUTPUT)}\n...[truncated]`;
}

/**
 * Describe a processing timeout for logs.
 * @returns {string} Message.
 */
function buildTimeoutMessage() {
    return `The slicing process timed out after ${Math.round(COMMAND_TIMEOUT_MS / 60000)} minutes.`;
}

/**
 * Execute command with argument array using execFile (no shell interpolation).
 * @param {string} executable Command executable path or name.
 * @param {string[]} args Command arguments array.
 * @returns {Promise<{stdout: string, stderr: string}>} Command output streams.
 */
function runCommand(executable, args = []) {
    return new Promise((resolve, reject) => {
        const options = {
            maxBuffer: MAX_COMMAND_OUTPUT_BYTES,
            timeout: COMMAND_TIMEOUT_MS,
            killSignal: 'SIGKILL',
            env: buildChildEnv()
        };
        const child = execFile(executable, args, options, (error, stdout, stderr) => {
            if (DEBUG_COMMAND_LOGS && stdout) console.log(`[CMD LOG]:\n${truncateLogOutput(stdout)}`);
            if (DEBUG_COMMAND_LOGS && stderr) console.error(`[CMD ERR]:\n${truncateLogOutput(stderr)}`);

            if (error) {
                if (error.killed) {
                    error.message = buildTimeoutMessage();
                }

                console.error(`[EXEC ERROR] Command failed: ${executable} ${args.join(' ')}`);
                if (stderr || stdout) {
                    console.error(`[EXEC OUTPUT]:\n${truncateLogOutput(stderr || stdout)}`);
                }
                error.stderr = stderr || stdout || error.message;
                return reject(error);
            }
            return resolve({ stdout, stderr });
        });
        preferAsOomVictim(child.pid);
    });
}

module.exports = {
    COMMAND_TIMEOUT_MS,
    DEBUG_COMMAND_LOGS,
    buildTimeoutMessage,
    runCommand,
    truncateLogOutput
};
