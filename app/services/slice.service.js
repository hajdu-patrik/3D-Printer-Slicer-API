/**
 * Slice pipeline orchestration shared by the synchronous endpoints and the async jobs.
 *
 * prepareSliceRequest() validates an upload, runSliceRequest() answers it from the result cache or
 * through the queue. Both work with plain `{status, body}` results and know nothing about Express responses.
 */

const fs = require('node:fs');
const path = require('node:path');
const { OUTPUT_DIR } = require('../config/paths');
const { getClientKey } = require('../utils/client-ip');
const { toLogValue } = require('../utils/logger');
const metrics = require('./metrics.service');
const { runCommand } = require('./slice/command');
const { buildOutputFilename, cleanupFiles } = require('./slice/common');
const { ENGINES } = require('./slice/engine');
const { RequestError, toErrorResult } = require('./slice/errors');
const { geometryWorkers } = require('./slice/geometry-worker');
const { prepareModel, renderPreview } = require('./slice/input-processing');
const { parseOutputDetailed } = require('./slice/model-stats');
const { parseSliceOptions } = require('./slice/options');
const { enqueueSliceJob, toQueueErrorResponse } = require('./slice/queue');
const { buildSliceSuccessResponse } = require('./slice/response');
const { sliceResultCache, hashFile, buildCacheKey, pickPricingOnlyFields } = require('./slice/result-cache');
const { applyTransformAndValidateModel } = require('./slice/transform');

/**
 * @typedef {{status: number, body: Record<string, unknown>}} SliceResult
 * @typedef {typeof ENGINES.prusa | typeof ENGINES.orca} SliceEngine
 * @typedef {object} SliceRequest
 * @property {SliceEngine} engine Slicer engine.
 * @property {import('multer').File} file Uploaded file.
 * @property {object} options Validated slice options.
 * @property {import('./slice/engine').SliceProfiles} [profiles] Selected profile files.
 * @property {string | null} [cacheKey] Result cache key, null when not cacheable.
 * @property {RequestError} [rejection] Unusable profile selection. An async job reports it through its status.
 */

/**
 * Compute the result cache key of a request.
 * @param {Omit<SliceRequest, 'cacheKey'>} request Request without key.
 * @returns {Promise<string | null>} Cache key or null when caching is not possible.
 */
async function computeCacheKey({ engine, file, options, profiles }) {
    if (!sliceResultCache.isEnabled()) return null;
    try {
        return buildCacheKey({
            fileHash: await hashFile(file.path),
            fileType: path.extname(file.originalname).toLowerCase(), // decides the parser
            engine: engine.key,
            options,
            profileFiles: [profiles.baseConfigFile, profiles.machineConfigFile, profiles.materialConfigFile]
        });
    } catch (err) {
        console.warn(`[CACHE] Could not hash upload: ${err.message}`);
        return null;
    }
}

/**
 * Validate an upload request. The uploaded file is removed when the request is rejected.
 * @param {import('express').Request} req Express request after the upload middleware.
 * @param {SliceEngine} engine Slicer engine.
 * @returns {Promise<SliceRequest>} Validated request.
 * @throws {RequestError} When the request is invalid.
 */
async function prepareSliceRequest(req, engine) {
    const { file } = req;
    try {
        if (!file) {
            throw new RequestError(400, 'NO_FILE_UPLOADED', 'No file uploaded (use key "choosenFile")');
        }
        const parsed = parseSliceOptions(req.body || {}, engine.forcedTechnology, engine.key);
        if (!parsed.isValid) {
            const { success, error, errorCode, ...details } = parsed.response;
            throw new RequestError(400, errorCode, error, details);
        }

        const request = { engine, file, options: parsed.options };
        try {
            request.profiles = engine.resolveProfiles(parsed.options);
        } catch (err) {
            if (!(err instanceof RequestError)) throw err;
            return { ...request, rejection: err };
        }
        return { ...request, cacheKey: await computeCacheKey(request) };
    } catch (err) {
        if (file) cleanupFiles([file.path]);
        metrics.recordSliceResult({ engine: engine.key, outcome: 'error', errorCode: err.body?.errorCode });
        throw err;
    }
}

/**
 * Run the slicer on a print-ready model and read the statistics of its output.
 * @param {SliceRequest} request Slice request.
 * @param {{processableFile: string, modelInfo: {height_mm: number}}} model Print-ready model.
 * @param {string} outputPath Final artifact path.
 * @param {string[]} filesCleanupList Temporary file collector.
 * @returns {Promise<object>} Print statistics.
 */
async function sliceModel({ engine, options, profiles, file }, model, outputPath, filesCleanupList) {
    const run = engine.prepareRun({ options, profiles, tempBase: file.path, outputPath, filesCleanupList });

    const profileNames = Object.values(engine.describeProfiles(profiles)).join(' + ');
    console.log(`[INFO] Slicing with ${profileNames} (layer=${options.layerHeight}, infill=${options.infillPercentage})...`);
    await runCommand(engine.executable, [...run.args, model.processableFile]);
    run.collectOutput();

    return parseOutputDetailed(outputPath, options.technology, options.layerHeight, model.modelInfo.height_mm, engine.key);
}

/**
 * Run every processing stage of a request.
 * @param {SliceRequest} request Slice request.
 * @param {string} outputPath Final artifact path.
 * @param {string[]} filesCleanupList Temporary file collector.
 * @returns {Promise<object>} Cacheable slicing artifacts (no pricing-only fields).
 */
async function produceArtifacts(request, outputPath, filesCleanupList) {
    const { engine, file, options, profiles } = request;
    const inputFile = file.path + path.extname(file.originalname).toLowerCase();
    fs.renameSync(file.path, inputFile);
    filesCleanupList.push(inputFile);

    const worker = geometryWorkers.acquire();
    try {
        const source = await prepareModel(worker, inputFile, options, filesCleanupList);
        const buildVolumeLimits = engine.resolveBuildVolumeLimits(profiles, options.technology);
        const model = await applyTransformAndValidateModel(
            worker, source, options.transformOptions, buildVolumeLimits, filesCleanupList
        );

        // The preview only reads the final model, so it can be rendered while the slicer is running.
        const previewTask = options.includePreview
            ? renderPreview(worker, model.processableFile, filesCleanupList)
            : Promise.resolve(null);
        const [stats, preview] = await Promise.all([
            sliceModel(request, model, outputPath, filesCleanupList),
            previewTask.finally(() => geometryWorkers.release(worker))
        ]);

        return {
            engine: engine.key,
            technology: options.technology,
            material: options.material,
            infillPercentage: options.infillPercentage,
            profiles: engine.describeProfiles(profiles),
            transformOptions: options.transformOptions,
            transformPlan: model.transformPlan,
            originalModelInfo: source.modelInfo,
            modelGeometry: model.modelInfo,
            modelBoundsValidation: model.modelBoundsValidation,
            buildVolumeLimits,
            stats,
            preview
        };
    } finally {
        geometryWorkers.release(worker);
    }
}

/**
 * Build the success result. Prices are always computed from the current pricing and quantity.
 * @param {object} artifacts Slicing artifacts.
 * @param {object} options Request options.
 * @param {boolean} cacheHit Whether the artifacts came from the result cache.
 * @returns {SliceResult} HTTP-equivalent result.
 */
function toSuccessResult(artifacts, options, cacheHit) {
    const body = buildSliceSuccessResponse({ ...artifacts, ...pickPricingOnlyFields(options) });
    return { status: 200, body: { ...body, cache_hit: cacheHit } };
}

/**
 * Answer a request from the result cache.
 * @param {SliceRequest} request Slice request.
 * @returns {SliceResult | null} Result or null on a miss.
 */
function findCachedResult({ engine, file, options, cacheKey }) {
    const artifacts = sliceResultCache.get(cacheKey);
    if (!artifacts) return null;

    cleanupFiles([file.path]);
    metrics.recordCacheLookup(true);
    metrics.recordSliceResult({ engine: engine.key, technology: options.technology, outcome: 'cache_hit' });
    return toSuccessResult(artifacts, options, true);
}

/**
 * Slice a request that owns a queue slot. Never throws.
 * @param {SliceRequest} request Slice request.
 * @returns {Promise<SliceResult>} HTTP-equivalent result.
 */
async function executeSliceRequest(request) {
    // An identical request may have finished while this one was waiting in the queue.
    const cached = findCachedResult(request);
    if (cached) return cached;
    if (request.cacheKey) metrics.recordCacheLookup(false);

    const { engine, file, options, cacheKey } = request;
    const startedAt = Date.now();
    const outputPath = path.join(OUTPUT_DIR, buildOutputFilename(file.originalname, options.technology));
    const filesCleanupList = [file.path];
    console.log(`[INFO] Request: ${toLogValue(file.originalname)} | Tech: ${options.technology} | Mat: ${toLogValue(options.material)}`);

    let result;
    try {
        const artifacts = await produceArtifacts(request, outputPath, filesCleanupList);
        result = toSuccessResult(artifacts, options, false);
        // A preview that failed once must not be missing from every later answer.
        if (artifacts.preview || !options.includePreview) sliceResultCache.set(cacheKey, artifacts);
    } catch (err) {
        // A failed slicer may leave a truncated artifact behind.
        filesCleanupList.push(outputPath);
        const { status, body } = toErrorResult(err, file.path);
        result = { status, body };
    }
    cleanupFiles(filesCleanupList);

    metrics.observeSliceDuration((Date.now() - startedAt) / 1000);
    metrics.recordSliceResult({
        engine: engine.key,
        technology: options.technology,
        outcome: result.status === 200 ? 'success' : 'error',
        errorCode: result.body.errorCode
    });
    return result;
}

/**
 * Answer a validated request: from the cache immediately, otherwise through the slice queue.
 * @param {SliceRequest} request Slice request.
 * @param {string} queueKey Per-client queue key.
 * @param {{onStart?: () => void}} [hooks] Lifecycle hooks.
 * @returns {Promise<SliceResult>} HTTP-equivalent result; rejects with queue-domain errors.
 */
async function runSliceRequest(request, queueKey, { onStart } = {}) {
    if (request.rejection) {
        const { status, body } = request.rejection;
        cleanupFiles([request.file.path]);
        metrics.recordSliceResult({
            engine: request.engine.key,
            technology: request.options.technology,
            outcome: 'error',
            errorCode: body.errorCode
        });
        return { status, body };
    }

    const cached = findCachedResult(request);
    if (cached) return cached;

    try {
        return await enqueueSliceJob(() => {
            onStart?.();
            return executeSliceRequest(request);
        }, { queueKey });
    } catch (err) {
        cleanupFiles([request.file.path]);
        const queueResponse = toQueueErrorResponse(err);
        if (queueResponse) metrics.recordQueueRejection(queueResponse.body.errorCode, 'enqueue');
        throw err;
    }
}

/**
 * Convert a validation or queue failure into a result.
 * @param {Error} err Failure raised before the slicing itself.
 * @returns {SliceResult} HTTP-equivalent result.
 */
function toSubmissionErrorResult(err) {
    if (err instanceof RequestError) return { status: err.status, body: err.body };

    const queueResponse = toQueueErrorResponse(err);
    if (queueResponse) return queueResponse;

    console.error('[ERROR] Slice request failed before processing:', err);
    return {
        status: 500,
        body: { success: false, error: 'Queue processing failed.', errorCode: 'QUEUE_INTERNAL_ERROR' }
    };
}

/**
 * Create the synchronous Express handler of an engine.
 * @param {SliceEngine} engine Slicer engine.
 * @returns {import('express').RequestHandler} Handler.
 */
function createSyncSliceHandler(engine) {
    return async function handleSlice(req, res) {
        let result;
        try {
            const request = await prepareSliceRequest(req, engine);
            result = await runSliceRequest(request, getClientKey(req));
        } catch (err) {
            result = toSubmissionErrorResult(err);
        }
        return res.status(result.status).json(result.body);
    };
}

module.exports = {
    handleSlicePrusa: createSyncSliceHandler(ENGINES.prusa),
    handleSliceOrca: createSyncSliceHandler(ENGINES.orca),
    prepareSliceRequest,
    runSliceRequest,
    toSubmissionErrorResult
};
