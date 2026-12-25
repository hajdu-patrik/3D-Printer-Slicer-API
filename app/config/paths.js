/**
 * Filesystem path configuration used by the API and converter scripts.
 */

const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = fs.existsSync(path.join(APP_ROOT, 'package.json'))
    ? APP_ROOT
    : path.resolve(APP_ROOT, '..');
const HELP_FILES_DIR = path.join(WORKSPACE_ROOT, 'input');
const OUTPUT_DIR = path.join(WORKSPACE_ROOT, 'output');
const CONFIGS_DIR = path.join(WORKSPACE_ROOT, 'configs');
const PRUSA_CONFIGS_DIR = path.join(CONFIGS_DIR, 'prusa');
const ORCA_CONFIGS_DIR = path.join(CONFIGS_DIR, 'orca');
const PRICING_FILE = path.join(CONFIGS_DIR, 'pricing.json');

/**
 * Ensure all runtime directories exist before processing requests.
 * @returns {void}
 */
function ensureRequiredDirectories() {
    for (const directory of [HELP_FILES_DIR, OUTPUT_DIR, PRUSA_CONFIGS_DIR, ORCA_CONFIGS_DIR]) {
        fs.mkdirSync(directory, { recursive: true });
    }
}

module.exports = {
    APP_ROOT,
    HELP_FILES_DIR,
    OUTPUT_DIR,
    PRUSA_CONFIGS_DIR,
    ORCA_CONFIGS_DIR,
    PRICING_FILE,
    ensureRequiredDirectories
};
