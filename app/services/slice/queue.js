/**
 * In-memory FIFO queue for bounded concurrent slicing jobs.
 */

const { DEFAULTS } = require('../../config/constants');
const { parsePositiveInt } = require('../../utils/env');

const MAX_SLICE_QUEUE_LENGTH = parsePositiveInt(process.env.MAX_SLICE_QUEUE_LENGTH, DEFAULTS.MAX_SLICE_QUEUE_LENGTH);
const MAX_SLICE_QUEUE_PER_IP = parsePositiveInt(process.env.MAX_SLICE_QUEUE_PER_IP, DEFAULTS.MAX_SLICE_QUEUE_PER_IP);
/** Longest delay setTimeout supports; larger values would fire at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;
const MAX_SLICE_QUEUE_WAIT_MS = Math.min(
    parsePositiveInt(process.env.MAX_SLICE_QUEUE_WAIT_MS, DEFAULTS.MAX_SLICE_QUEUE_WAIT_MS),
    MAX_TIMER_MS
);
const MAX_CONCURRENT_SLICES = parsePositiveInt(process.env.MAX_CONCURRENT_SLICES, DEFAULTS.MAX_CONCURRENT_SLICES);

const sliceQueue = [];
let activeSliceJobs = 0;
const queuedByKey = new Map();
const activeByKey = new Map();

/**
 * Base queue-domain error carrying stable API mapping metadata.
 */
class SliceQueueError extends Error {
    /**
     * @param {string} message User-facing error message.
     * @param {number} status HTTP status code.
     * @param {string} errorCode Stable API error code.
     */
    constructor(message, status, errorCode) {
        super(message);
        this.name = this.constructor.name;
        this.status = status;
        this.errorCode = errorCode;
    }
}

/**
 * Queue overflow error.
 */
class SliceQueueFullError extends SliceQueueError {
    constructor() {
        super('Slice queue is full. Please retry later.', 503, 'SLICE_QUEUE_FULL');
    }
}

/**
 * Queue wait-time timeout error.
 */
class SliceQueueTimeoutError extends SliceQueueError {
    constructor() {
        super('Slice job timed out while waiting in queue.', 503, 'SLICE_QUEUE_TIMEOUT');
    }
}

/**
 * Per-client fairness cap error.
 */
class SliceQueueClientLimitError extends SliceQueueError {
    constructor() {
        super('Too many queued slice jobs for this client. Please wait and retry.', 429, 'SLICE_QUEUE_CLIENT_LIMIT');
    }
}

/**
 * Normalize queue-domain errors into stable API response payload metadata.
 * @param {Error} err Queue error.
 * @returns {{status: number, body: {success: boolean, error: string, errorCode: string}} | null} Queue response mapping.
 */
function toQueueErrorResponse(err) {
    if (err instanceof SliceQueueError) {
        return {
            status: err.status,
            body: {
                success: false,
                error: err.message,
                errorCode: err.errorCode
            }
        };
    }

    return null;
}

/**
 * Increment tracked count for key.
 * @param {Map<string, number>} map Counter map.
 * @param {string} key Counter key.
 * @returns {void}
 */
function incrementKeyCount(map, key) {
    map.set(key, (map.get(key) || 0) + 1);
}

/**
 * Decrement tracked count for key.
 * @param {Map<string, number>} map Counter map.
 * @param {string} key Counter key.
 * @returns {void}
 */
function decrementKeyCount(map, key) {
    const nextValue = (map.get(key) || 0) - 1;
    if (nextValue > 0) {
        map.set(key, nextValue);
    } else {
        map.delete(key);
    }
}

/**
 * Get total queued+active jobs for a queue key.
 * @param {string} queueKey Queue ownership key.
 * @returns {number} Total pending and active jobs.
 */
function getTotalJobsForKey(queueKey) {
    return (queuedByKey.get(queueKey) || 0) + (activeByKey.get(queueKey) || 0);
}

/**
 * Reject a job that waited too long. It leaves the queue at once, so its place is free again.
 * @param {{queueKey: string, reject: (err: Error) => void}} job Waiting job.
 * @returns {void}
 */
function expireSliceJob(job) {
    const index = sliceQueue.indexOf(job);
    if (index === -1) return;
    sliceQueue.splice(index, 1);
    decrementKeyCount(queuedByKey, job.queueKey);
    job.reject(new SliceQueueTimeoutError());
}

/**
 * Dispatch waiting slice jobs while free execution slots are available.
 * @returns {void}
 */
function runNextSliceJob() {
    while (activeSliceJobs < MAX_CONCURRENT_SLICES && sliceQueue.length > 0) {
        const nextJob = sliceQueue.shift();
        clearTimeout(nextJob.waitTimer);
        decrementKeyCount(queuedByKey, nextJob.queueKey);
        activeSliceJobs += 1;
        incrementKeyCount(activeByKey, nextJob.queueKey);

        // The async wrapper keeps the slot accounting right even when a task throws synchronously.
        (async () => nextJob.task())()
            .then(nextJob.resolve, nextJob.reject)
            .finally(() => {
                activeSliceJobs -= 1;
                decrementKeyCount(activeByKey, nextJob.queueKey);
                runNextSliceJob();
            });
    }
}

/**
 * Advisory capacity check mirroring enqueueSliceJob rejections (used before uploads are accepted).
 * Throws the same typed queue errors; the authoritative check stays inside enqueueSliceJob.
 * @param {string} [queueKeyInput] Queue ownership key (client IP).
 * @returns {void}
 */
function assertSliceQueueCapacity(queueKeyInput) {
    const queueKey = String(queueKeyInput || 'anonymous');

    if (sliceQueue.length >= MAX_SLICE_QUEUE_LENGTH) {
        throw new SliceQueueFullError();
    }

    if (getTotalJobsForKey(queueKey) >= MAX_SLICE_QUEUE_PER_IP) {
        throw new SliceQueueClientLimitError();
    }
}

/**
 * Queue a slicing task and execute it when capacity becomes available.
 * @template T
 * @param {() => Promise<T>} task Async slicing task.
 * @param {{queueKey?: string}} [options] Queue behavior options.
 * @returns {Promise<T>} Task result once executed.
 */
function enqueueSliceJob(task, options = {}) {
    const queueKey = String(options.queueKey || 'anonymous');

    return new Promise((resolve, reject) => {
        assertSliceQueueCapacity(queueKey);
        const job = { task, resolve, reject, queueKey };
        job.waitTimer = setTimeout(() => expireSliceJob(job), MAX_SLICE_QUEUE_WAIT_MS);
        sliceQueue.push(job);
        incrementKeyCount(queuedByKey, queueKey);
        runNextSliceJob();
    });
}

/**
 * Get current queue status for health check diagnostics.
 * @returns {{queueLength: number, activeJobs: number, maxConcurrent: number, maxQueueLength: number}}
 */
function getQueueStatus() {
    return {
        queueLength: sliceQueue.length,
        activeJobs: activeSliceJobs,
        maxConcurrent: MAX_CONCURRENT_SLICES,
        maxQueueLength: MAX_SLICE_QUEUE_LENGTH,
        maxQueuePerClient: MAX_SLICE_QUEUE_PER_IP
    };
}

module.exports = {
    enqueueSliceJob,
    assertSliceQueueCapacity,
    getQueueStatus,
    toQueueErrorResponse,
    SliceQueueError,
    SliceQueueFullError,
    SliceQueueTimeoutError,
    SliceQueueClientLimitError
};
