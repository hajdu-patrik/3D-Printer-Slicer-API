/**
 * Shared slice pipeline utilities.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/** Keeps generated names far below the 255-byte file name limit. */
const MAX_OUTPUT_BASE_NAME_LENGTH = 100;

/**
 * Normalize output base filename for safe filesystem usage.
 * @param {string} fileName Original uploaded filename.
 * @returns {string} Sanitized base name.
 */
function sanitizeOutputBaseName(fileName) {
    const parsedName = path.parse(fileName || '').name;
    const normalized = parsedName
        .trim()
        .replaceAll(/[^a-zA-Z0-9]+/g, '-')
        .slice(0, MAX_OUTPUT_BASE_NAME_LENGTH)
        .replaceAll(/(^-)|(-$)/g, '');

    return normalized || 'output';
}

/**
 * Build a unique output artifact filename.
 * @param {string} originalFileName Original uploaded file name.
 * @param {'FDM'|'SLA'} technology Active technology.
 * @returns {string} Generated output file name.
 */
function buildOutputFilename(originalFileName, technology) {
    const extension = technology === 'SLA' ? 'sl1' : 'gcode';
    const baseName = sanitizeOutputBaseName(originalFileName);
    const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

    return `${baseName}-output-${uniqueSuffix}.${extension}`;
}

/**
 * Round finite numeric value to 3 decimals.
 * @param {number} value Input numeric value.
 * @returns {number} Rounded number or `0` for non-finite values.
 */
function roundToThree(value) {
    if (!Number.isFinite(value)) return 0;
    return Math.round(value * 1000) / 1000;
}

/**
 * Round XYZ dimension object to 3 decimal precision.
 * @param {{x: number, y: number, z: number}} dimensions Raw dimensions.
 * @returns {{x: number, y: number, z: number}} Rounded dimensions.
 */
function roundDimensions(dimensions) {
    return {
        x: roundToThree(dimensions.x),
        y: roundToThree(dimensions.y),
        z: roundToThree(dimensions.z)
    };
}

/**
 * Create a per-request isolated output directory under the output root.
 * @param {string} outputRootDir Root output directory path.
 * @returns {string} Created directory path.
 */
function createIsolatedOutputDir(outputRootDir) {
    const dirPath = path.join(outputRootDir, `orca-job-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(dirPath);
    return dirPath;
}

/**
 * Move the single G-code file generated in an isolated directory to its final path.
 * @param {string} outputDir Isolated output directory.
 * @param {string} targetPath Final output path.
 * @returns {void}
 */
function moveSingleGcodeFile(outputDir, targetPath) {
    const generated = fs.readdirSync(outputDir).filter((name) => name.toLowerCase().endsWith('.gcode'));
    if (generated.length !== 1) {
        throw new Error(`Expected one generated .gcode file in ${outputDir}, got ${generated.length}.`);
    }
    fs.renameSync(path.join(outputDir, generated[0]), targetPath);
}

/**
 * Delete temporary files/directories created for request processing.
 * @param {string[]} fileList Paths to remove.
 * @returns {void}
 */
function cleanupFiles(fileList) {
    for (const file of fileList) {
        try {
            fs.rmSync(file, { recursive: true, force: true });
        } catch (err) {
            console.error(`[CLEANUP ERROR] Could not delete ${file}: ${err.message}`);
        }
    }
}

module.exports = {
    buildOutputFilename,
    roundToThree,
    roundDimensions,
    createIsolatedOutputDir,
    moveSingleGcodeFile,
    cleanupFiles
};
