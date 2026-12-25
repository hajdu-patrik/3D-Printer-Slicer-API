/**
 * Multipart upload middleware: a single model file on 'choosenFile' plus the text options.
 */

const multer = require('multer');
const path = require('node:path');
const { HELP_FILES_DIR } = require('../config/paths');
const { DEFAULTS, UPLOAD_EXTENSIONS } = require('../config/constants');
const { parsePositiveInt } = require('../utils/env');

const UPLOAD_FIELD_NAME = 'choosenFile';

/**
 * Create an error handled by the global error handler.
 * @param {string} message Error message.
 * @param {string} code Rule code (see errorHandler).
 * @returns {Error & {code: string}} Error instance.
 */
function createUploadError(message, code) {
    return Object.assign(new Error(message), { code });
}

const parseMultipart = multer({
    dest: HELP_FILES_DIR,
    limits: {
        fileSize: parsePositiveInt(process.env.MAX_UPLOAD_BYTES, DEFAULTS.MAX_UPLOAD_BYTES),
        fields: DEFAULTS.MAX_UPLOAD_FIELDS,
        fieldSize: DEFAULTS.MAX_UPLOAD_FIELD_BYTES,
        // The parser walks every index up to the largest one in a field name such as a[4294967294].
        fieldArrayIndexLimit: DEFAULTS.MAX_UPLOAD_FIELDS,
        fieldNestingDepth: DEFAULTS.MAX_UPLOAD_FIELD_DEPTH,
        // Browsers send an empty part for every unused file input, so files are bounded by the part count.
        parts: DEFAULTS.MAX_UPLOAD_FIELDS + 1
    },
    fileFilter: (req, file, cb) => {
        const isSupported = UPLOAD_EXTENSIONS.has(path.extname(file.originalname).toLowerCase());
        cb(isSupported ? null : createUploadError('Unsupported file format.', 'UNSUPPORTED_FILE_FORMAT'), isSupported);
    }
}).single(UPLOAD_FIELD_NAME);

/**
 * Parse the upload. A malformed multipart body is a client error; the parser reports it as a plain Error.
 * @param {import('express').Request} req Express request.
 * @param {import('express').Response} res Express response.
 * @param {import('express').NextFunction} next Next middleware.
 * @returns {void}
 */
function uploadModelFile(req, res, next) {
    parseMultipart(req, res, (err) => {
        next(err && !err.code && !err.status ? createUploadError(err.message, 'MALFORMED_MULTIPART') : err);
    });
}

module.exports = { uploadModelFile };
