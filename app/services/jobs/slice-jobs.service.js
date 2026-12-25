/**
 * Async slice job submission and status lookup (additive to the synchronous slice endpoints).
 */

const { getClientKey } = require('../../utils/client-ip');
const { cleanupFiles } = require('../slice/common');
const { ENGINES } = require('../slice/engine');
const { assertSliceQueueCapacity, toQueueErrorResponse } = require('../slice/queue');
const { sliceJobStore, JobStore } = require('./job-store');
const metrics = require('../metrics.service');
const { prepareSliceRequest, runSliceRequest, toSubmissionErrorResult } = require('../slice.service');

/**
 * Reserve a job id once the queue is known to have room.
 * @param {string} queueKey Per-client queue key.
 * @returns {string} Job id.
 */
function reserveJob(queueKey) {
    try {
        assertSliceQueueCapacity(queueKey);
    } catch (err) {
        const queueResponse = toQueueErrorResponse(err);
        if (queueResponse) metrics.recordQueueRejection(queueResponse.body.errorCode, 'precheck');
        throw err;
    }
    return sliceJobStore.create().jobId;
}

/**
 * Create an async submit handler (202 + jobId) for an engine.
 * Validation failures and queue rejections are returned synchronously with the sync-endpoint bodies.
 * @param {typeof ENGINES.prusa | typeof ENGINES.orca} engine Slicer engine.
 * @returns {import('express').RequestHandler} Handler.
 */
function createSubmitJobHandler(engine) {
    return async function submitSliceJob(req, res) {
        const queueKey = getClientKey(req);
        let request;
        let jobId;
        try {
            request = await prepareSliceRequest(req, engine);
            // No await between this check and runSliceRequest(), so a queue rejection can never
            // surface after the 202 was promised.
            jobId = reserveJob(queueKey);
        } catch (err) {
            if (request) cleanupFiles([request.file.path]);
            const { status, body } = err.errorCode === 'JOB_STORE_FULL'
                ? { status: err.status, body: { success: false, error: err.message, errorCode: err.errorCode } }
                : toSubmissionErrorResult(err);
            return res.status(status).json(body);
        }

        runSliceRequest(request, queueKey, { onStart: () => sliceJobStore.markProcessing(jobId) })
            .catch(toSubmissionErrorResult)
            .then((result) => sliceJobStore.complete(jobId, result));

        return res.status(202).json({
            success: true,
            jobId,
            status: 'queued',
            statusUrl: `/slice/jobs/${jobId}`
        });
    };
}

/**
 * GET /slice/jobs/:jobId handler.
 * @param {import('express').Request} req Express request.
 * @param {import('express').Response} res Express response.
 * @returns {import('express').Response} Response.
 */
function getSliceJobStatus(req, res) {
    const { jobId } = req.params;
    if (!JobStore.isValidJobId(jobId)) {
        return res.status(400).json({
            success: false,
            error: 'Invalid job id.',
            errorCode: 'INVALID_JOB_ID'
        });
    }

    const job = sliceJobStore.get(jobId);
    if (!job) {
        return res.status(404).json({
            success: false,
            error: 'Job not found or expired.',
            errorCode: 'JOB_NOT_FOUND'
        });
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(job);
}

module.exports = {
    submitPrusaSliceJob: createSubmitJobHandler(ENGINES.prusa),
    submitOrcaSliceJob: createSubmitJobHandler(ENGINES.orca),
    getSliceJobStatus
};
