/**
 * System route definitions for health, static icon, and protected operational endpoints.
 */

const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { ZipArchive } = require('archiver');
const { APP_ROOT, OUTPUT_DIR, PRUSA_CONFIGS_DIR, ORCA_CONFIGS_DIR } = require('../config/paths');
const requireAdmin = require('../middleware/requireAdmin');
const { adminRateLimiter } = require('../middleware/rateLimit');
const { getClientIp } = require('../utils/client-ip');
const {
    BULK_DOWNLOAD_ALL_TOKEN,
    getValidatedOutputFile,
    getValidatedOutputFiles,
    listOutputFileSummaries,
    validateBulkDownloadLimits
} = require('../services/admin-output.service');
const { checkPythonAvailability } = require('../services/python-status.service');
const { getQueueStatus } = require('../services/slice/queue');
const { renderMetrics } = require('../services/metrics.service');
const { sliceJobStore } = require('../services/jobs/job-store');
const { sliceResultCache } = require('../services/slice/result-cache');

const router = express.Router();

/**
 * Liveness endpoint used by monitors and container health checks.
 * @param {import('express').Request} req Express request object.
 * @param {import('express').Response} res Express response object.
 * @returns {import('express').Response}
 */
router.get('/health', (req, res) => {
    res.status(200).json({ status: 'OK', uptime: process.uptime() });
});

/**
 * Detailed health check which diagnostics subsystem availability (slicer paths, Python, queue).
 * @param {import('express').Request} req Express request object.
 * @param {import('express').Response} res Express response object.
 * @returns {Promise<import('express').Response>}
 */
router.get('/health/detailed', adminRateLimiter, requireAdmin, async (req, res) => {
    try {
        const timestamp = new Date().toISOString();
        const uptime = process.uptime();

        const slicerPathsOK = {
            prusa: fs.existsSync(PRUSA_CONFIGS_DIR),
            orca: fs.existsSync(ORCA_CONFIGS_DIR)
        };
        const outputDirAccessible = fs.existsSync(OUTPUT_DIR);
        const queueStatus = getQueueStatus();
        const pythonStatus = await checkPythonAvailability();

        const healthReport = {
            timestamp,
            status:
                slicerPathsOK.prusa && slicerPathsOK.orca && outputDirAccessible && pythonStatus.available
                    ? 'OK'
                    : 'DEGRADED',
            uptime,
            subsystems: {
                slicers: {
                    prusa: { available: slicerPathsOK.prusa },
                    orca: { available: slicerPathsOK.orca }
                },
                storage: {
                    outputDir: { accessible: outputDirAccessible }
                },
                queue: queueStatus,
                python: {
                    available: pythonStatus.available,
                    version: pythonStatus.version
                }
            }
        };

        const statusCode = healthReport.status === 'OK' ? 200 : 503;
        return res.status(statusCode).json(healthReport);
    } catch (error_) {
        console.error('[HEALTH DETAILED ERROR]', error_.message);
        return res.status(500).json({
            status: 'ERROR',
            timestamp: new Date().toISOString(),
            error: 'Internal server error while checking system health.'
        });
    }
});

/**
 * Prometheus text-format metrics (admin-protected).
 * @param {import('express').Request} req Express request object.
 * @param {import('express').Response} res Express response object.
 * @returns {import('express').Response}
 */
router.get('/metrics', adminRateLimiter, requireAdmin, (req, res) => {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(renderMetrics({
        queue: getQueueStatus(),
        jobsByStatus: sliceJobStore.countByStatus(),
        cache: { size: sliceResultCache.size }
    }));
});

/**
 * Favicon endpoint serving static icon if available.
 * @param {import('express').Request} req Express request object.
 * @param {import('express').Response} res Express response object.
 * @returns {void}
 */
router.get('/favicon.ico', (req, res) => {
    const faviconPath = path.join(APP_ROOT, 'static', 'favicon.ico');
    if (fs.existsSync(faviconPath)) {
        res.sendFile(faviconPath);
    } else {
        res.status(404).end();
    }
});

/**
 * Serialize a service failure.
 * @param {import('express').Response} res Express response object.
 * @param {{status: number, error: string, errorCode: string}} failure Failure details.
 * @returns {import('express').Response} Serialized response.
 */
function sendFailure(res, { status, error, errorCode }) {
    return res.status(status).json({ success: false, error, errorCode });
}

/**
 * Protected endpoint to list generated slicing output files.
 * @param {import('express').Request} req Express request object.
 * @param {import('express').Response} res Express response object.
 * @returns {import('express').Response}
 */
router.get('/admin/output-files', adminRateLimiter, requireAdmin, (req, res) => {
    const outputFiles = listOutputFileSummaries();
    if (!outputFiles.success) {
        console.error('[ADMIN OUTPUT FILES ERROR]', outputFiles.error);
        return sendFailure(res, outputFiles);
    }

    if (outputFiles.files.length === 0) {
        return res.status(200).json({
            success: true,
            message: 'Output directory is empty.',
            total: 0,
            files: []
        });
    }

    return res.status(200).json(outputFiles);
});

/**
 * Stream every valid output file as one ZIP archive.
 * @param {import('express').Request} req Express request object.
 * @param {import('express').Response} res Express response object.
 * @returns {import('express').Response | void}
 */
function sendAllOutputFiles(req, res) {
    const outputFiles = getValidatedOutputFiles();
    if (!outputFiles.success) return sendFailure(res, outputFiles);

    const { files } = outputFiles;
    if (files.length === 0) {
        return sendFailure(res, { status: 404, error: 'Output files not found.', errorCode: 'OUTPUT_FILES_NOT_FOUND' });
    }

    const limits = validateBulkDownloadLimits(files);
    if (!limits.success) return sendFailure(res, limits);

    console.log(
        `[ADMIN DOWNLOAD] ${BULK_DOWNLOAD_ALL_TOKEN} requested by ${getClientIp(req)} (requestId=${req.requestId}) -> ${files.length} files, ${limits.totalBytes} bytes`
    );

    const archive = new ZipArchive({ zlib: { level: 6 } });
    const handleArchiveFailure = (err) => {
        console.error(`[ADMIN DOWNLOAD ERROR] ${err.message} (requestId=${req.requestId})`);
        if (res.headersSent) {
            res.destroy(err);
            return;
        }
        res.removeHeader('Content-Disposition');
        sendFailure(res, { status: 500, error: 'Failed to download output files.', errorCode: 'BULK_DOWNLOAD_FAILED' });
    };
    archive.on('warning', (warning) => console.warn(`[ADMIN DOWNLOAD WARN] ${warning.message}`));
    archive.on('error', handleArchiveFailure);
    res.on('close', () => {
        if (!res.writableEnded) archive.abort();
    });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="output-files-${Date.now()}.zip"`);
    archive.pipe(res);
    for (const file of files) {
        archive.file(file.realPath, { name: file.fileName });
    }
    // Failures are reported through the 'error' event as well.
    archive.finalize().catch(() => {});
}

/**
 * Protected endpoint for downloading one generated output file, or all of them with the ALL token.
 * @param {import('express').Request} req Express request object.
 * @param {import('express').Response} res Express response object.
 * @returns {import('express').Response | void}
 */
router.get('/admin/download/:fileName', adminRateLimiter, requireAdmin, (req, res) => {
    const fileName = req.params.fileName.trim();
    if (fileName.toUpperCase() === BULK_DOWNLOAD_ALL_TOKEN) return sendAllOutputFiles(req, res);

    const file = getValidatedOutputFile(fileName);
    if (!file.success) return sendFailure(res, file);

    console.log(`[ADMIN DOWNLOAD] ${file.fileName} requested by ${getClientIp(req)} (requestId=${req.requestId})`);
    return res.download(file.realPath, file.fileName, (err) => {
        if (err && !res.headersSent) {
            sendFailure(res, { status: 500, error: 'Failed to download output file.', errorCode: 'DOWNLOAD_FAILED' });
        }
    });
});

module.exports = router;
