/**
 * Archive guards: bounded inspection and extraction of uploaded ZIP files and ZIP-based models (3MF).
 */

const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Writable } = require('node:stream');
const yauzl = require('yauzl');
const { DEFAULTS, MODEL_EXTENSIONS } = require('../../config/constants');
const { parsePositiveInt } = require('../../utils/env');

const MAX_ZIP_UNCOMPRESSED_BYTES = parsePositiveInt(
    process.env.MAX_ZIP_UNCOMPRESSED_BYTES,
    DEFAULTS.MAX_ZIP_UNCOMPRESSED_BYTES
);
const MAX_ZIP_ENTRIES = parsePositiveInt(process.env.MAX_ZIP_ENTRIES, DEFAULTS.MAX_ZIP_ENTRIES);

/**
 * Rejected archive. `code` selects the client response.
 */
class ArchiveError extends Error {
    /**
     * @param {string} message Reason (logs only).
     * @param {'INVALID_SOURCE_ARCHIVE'|'INVALID_SOURCE_GEOMETRY'} [code] API error code.
     */
    constructor(message, code = 'INVALID_SOURCE_ARCHIVE') {
        super(message);
        this.name = 'ArchiveError';
        this.code = code;
    }
}

/**
 * Detect unsafe ZIP entry names (path traversal / absolute paths).
 * @param {string} entryPath ZIP internal entry name.
 * @returns {boolean} True when the entry path is unsafe.
 */
function isUnsafeZipPath(entryPath) {
    const normalized = path.posix.normalize(entryPath).replaceAll('\\', '/');
    if (path.posix.isAbsolute(normalized)) return true;
    return normalized.split('/').includes('..');
}

/**
 * Read the central directory and enforce encryption, path, entry-count and declared-size limits.
 * @param {import('yauzl').ZipFile} zipFile Open archive.
 * @returns {Promise<import('yauzl').Entry[]>} File entries (directories excluded).
 */
async function listCheckedEntries(zipFile) {
    const files = [];
    let totalUncompressed = 0;

    for await (const entry of zipFile.eachEntry()) {
        if (entry.isEncrypted()) {
            throw new ArchiveError('Encrypted ZIP files are not supported.');
        }
        if (isUnsafeZipPath(entry.fileName)) {
            throw new ArchiveError('ZIP contains unsafe file paths.');
        }
        totalUncompressed += entry.uncompressedSize;
        if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
            throw new ArchiveError('ZIP extracted size exceeds allowed limit.');
        }
        if (entry.fileName.endsWith('/')) continue;
        files.push(entry);
        if (files.length > MAX_ZIP_ENTRIES) {
            throw new ArchiveError('ZIP contains too many files.');
        }
    }
    return files;
}

/**
 * Open an archive, run a task on its checked entries and always close it.
 * @template T
 * @param {string} zipPath Archive path.
 * @param {(zipFile: import('yauzl').ZipFile, entries: import('yauzl').Entry[]) => Promise<T>} task Work on the open archive.
 * @returns {Promise<T>} Task result.
 * @throws {ArchiveError} For every malformed or rejected archive.
 */
async function withArchive(zipPath, task) {
    let zipFile;
    try {
        zipFile = await yauzl.openPromise(zipPath, { autoClose: false });
        return await task(zipFile, await listCheckedEntries(zipFile));
    } catch (err) {
        if (err instanceof ArchiveError) throw err;
        throw new ArchiveError(`Unreadable ZIP archive: ${err.message}`);
    } finally {
        zipFile?.close();
    }
}

/**
 * Extract the single supported model file of an uploaded ZIP archive.
 * The archive only contributes the extension (lowercased, allowlisted) of the extracted file; its own
 * file name never reaches the file system or the converters.
 * @param {string} zipPath Uploaded ZIP path.
 * @param {string[]} filesCleanupList Collector for temp paths.
 * @returns {Promise<string>} Extracted file path.
 */
async function extractFirstSupportedFromZip(zipPath, filesCleanupList) {
    console.log('[INFO] Extracting ZIP...');
    return withArchive(zipPath, async (zipFile, entries) => {
        if (entries.some((entry) => !MODEL_EXTENSIONS.has(path.extname(entry.fileName).toLowerCase()))) {
            throw new ArchiveError('ZIP contains unsupported file type.');
        }
        if (entries.length !== 1) {
            throw new ArchiveError('ZIP must contain exactly one supported source file.');
        }

        const [entry] = entries;
        const extractedPath = `${zipPath}_model${path.extname(entry.fileName).toLowerCase()}`;
        filesCleanupList.push(extractedPath);
        await pipeline(await zipFile.openReadStreamPromise(entry), fs.createWriteStream(extractedPath, { flags: 'wx' }));
        return extractedPath;
    });
}

/**
 * Verify a ZIP-based model format (3MF) before a parser inflates it into memory.
 * Every entry is inflated and discarded once, because the declared sizes can lie.
 * @param {string} modelPath Model file path.
 * @returns {Promise<void>} Resolves when the archive respects the limits.
 */
async function assertSafeModelContainer(modelPath) {
    try {
        await withArchive(modelPath, async (zipFile, entries) => {
            for (const entry of entries) {
                const discard = new Writable({ write: (chunk, encoding, done) => done() });
                await pipeline(await zipFile.openReadStreamPromise(entry), discard);
            }
        });
    } catch (err) {
        throw new ArchiveError(`3MF container rejected. ${err.message}`, 'INVALID_SOURCE_GEOMETRY');
    }
}

module.exports = {
    ArchiveError,
    assertSafeModelContainer,
    extractFirstSupportedFromZip
};
