/**
 * Pre-warmed Python geometry workers (app/worker.py).
 *
 * One worker serves one slice request and is discarded afterwards, so models never share a process.
 * A standby worker with its heavy imports already done waits for the next request.
 */

const path = require('node:path');
const { spawn } = require('node:child_process');
const { APP_ROOT } = require('../../config/paths');
const { PYTHON_EXECUTABLE } = require('../../config/python');
const { DEFAULTS } = require('../../config/constants');
const { buildChildEnv, preferAsOomVictim } = require('../../utils/child-process');
const { parseNonNegativeInt } = require('../../utils/env');
const { COMMAND_TIMEOUT_MS, DEBUG_COMMAND_LOGS, buildTimeoutMessage } = require('./command');

const WARM_WORKER_COUNT = parseNonNegativeInt(process.env.PYTHON_WARM_WORKERS, DEFAULTS.PYTHON_WARM_WORKERS);
/** Replies are small metric objects. A worker that sends more is broken or under the control of its model. */
const MAX_REPLY_CHARS = 64 * 1024;
const WORKER_COMMAND = Object.freeze([PYTHON_EXECUTABLE, path.join(APP_ROOT, 'worker.py')]);

/**
 * Failure of one geometry step. `code` is set by the worker, `killed` marks a timeout,
 * `signal` a process that was ended from outside.
 */
class GeometryStepError extends Error {
    /**
     * @param {string} message Failure description (logs only, never sent to clients).
     * @param {{code?: string, stderr?: string, killed?: boolean, signal?: string | null}} [details] Classification data.
     */
    constructor(message, { code = 'PROCESSING_FAILED', stderr = '', killed = false, signal = null } = {}) {
        super(message);
        this.name = 'GeometryStepError';
        this.code = code;
        this.stderr = stderr;
        this.killed = killed;
        this.signal = signal;
    }
}

class GeometryWorker {
    /**
     * @param {{command?: readonly string[], timeoutMs?: number}} [config] Process command and per-step timeout.
     */
    constructor({ command = WORKER_COMMAND, timeoutMs = COMMAND_TIMEOUT_MS } = {}) {
        this.timeoutMs = timeoutMs;
        this.pending = null;
        this.stderrTail = '';
        this.replyBuffer = '';
        this.alive = true;

        const [executable, ...args] = command;
        this.child = spawn(executable, args, { cwd: APP_ROOT, env: buildChildEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
        preferAsOomVictim(this.child.pid);

        this.child.on('error', (err) => this.onExit(`could not start: ${err.message}`));
        this.child.on('close', (code, signal) => this.onExit(`exited unexpectedly (code=${code}, signal=${signal})`, signal));
        this.child.stdin.on('error', () => { /* reported through close */ });
        this.child.stderr.setEncoding('utf8').on('data', (chunk) => {
            this.stderrTail = (this.stderrTail + chunk).slice(-DEFAULTS.MAX_LOG_OUTPUT);
        });
        this.child.stdout.setEncoding('utf8').on('data', (chunk) => this.onOutput(chunk));
    }

    /**
     * Run one step. Steps of a worker are strictly sequential.
     * @param {string} op Operation name (see OPERATIONS in worker.py).
     * @param {Record<string, unknown>} args Operation arguments.
     * @returns {Promise<Record<string, any>>} Operation result.
     */
    run(op, args) {
        if (!this.alive) return Promise.reject(new GeometryStepError(`Geometry worker is not running (${op}).`));
        if (this.pending) return Promise.reject(new GeometryStepError(`Geometry worker is busy (${op}).`));

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.settle(new GeometryStepError(buildTimeoutMessage(), { killed: true }));
                this.dispose();
            }, this.timeoutMs);
            this.pending = { op, resolve, reject, timer };
            this.child.stdin.write(`${JSON.stringify({ op, args })}\n`);
        });
    }

    onOutput(chunk) {
        if (!this.alive) return;
        const lines = (this.replyBuffer + chunk).split('\n');
        this.replyBuffer = lines.pop();
        for (const line of lines) this.onReply(line);

        if (this.replyBuffer.length > MAX_REPLY_CHARS) {
            this.replyBuffer = '';
            this.settle(new GeometryStepError('Geometry worker reply is too long.', { stderr: this.stderrTail }));
            this.dispose();
        }
    }

    onReply(line) {
        let reply;
        try {
            reply = JSON.parse(line);
        } catch {
            reply = null;
        }
        if (typeof reply?.ok !== 'boolean') {
            this.settle(new GeometryStepError('Geometry worker sent an unreadable reply.', { stderr: this.stderrTail }));
        } else if (reply.ok) {
            this.settle(null, reply.result);
        } else {
            this.settle(new GeometryStepError(reply.error, { code: reply.code, stderr: this.stderrTail }));
        }
    }

    onExit(reason, signal = null) {
        const endedFromOutside = this.alive; // dispose() clears the flag first
        this.alive = false;
        this.settle(new GeometryStepError(`Geometry worker ${reason}.`, {
            stderr: this.stderrTail,
            signal: endedFromOutside ? signal : null
        }));
    }

    settle(error, result) {
        if (!this.pending) return;
        const { op, resolve, reject, timer } = this.pending;
        this.pending = null;
        clearTimeout(timer);

        if (this.stderrTail && (error || DEBUG_COMMAND_LOGS)) {
            console.log(`[GEOMETRY ${op}]:\n${this.stderrTail}`);
        }
        this.stderrTail = '';
        if (error) reject(error);
        else resolve(result);
    }

    /** Stop the process; a running step is rejected. */
    dispose() {
        this.alive = false;
        this.child.kill('SIGKILL');
    }
}

class GeometryWorkerPool {
    /**
     * @param {{size: number, createWorker?: () => GeometryWorker}} config Standby count and worker factory.
     */
    constructor({ size, createWorker = () => new GeometryWorker() }) {
        this.size = size;
        this.createWorker = createWorker;
        this.standby = [];
        this.closed = false;
    }

    /** Start standby workers up to the configured count. A failed start never affects the running request. */
    refill() {
        this.standby = this.standby.filter((worker) => worker.alive);
        try {
            while (!this.closed && this.standby.length < this.size) {
                this.standby.push(this.createWorker());
            }
        } catch (err) {
            console.error(`[GEOMETRY] Could not start a standby worker: ${err.message}`);
        }
    }

    /**
     * Hand out a dedicated worker for one request, a warm one when available.
     * @returns {GeometryWorker} Worker; must be given back with release().
     */
    acquire() {
        while (this.standby.length > 0) {
            const worker = this.standby.shift();
            if (worker.alive) return worker;
        }
        return this.createWorker();
    }

    /**
     * Discard a worker after its request and prepare the next one. Safe to call twice.
     * @param {GeometryWorker} worker Worker from acquire().
     * @returns {void}
     */
    release(worker) {
        worker.dispose();
        this.refill();
    }

    /** Stop every standby worker (server shutdown). */
    close() {
        this.closed = true;
        for (const worker of this.standby.splice(0)) worker.dispose();
    }
}

const geometryWorkers = new GeometryWorkerPool({ size: WARM_WORKER_COUNT });

module.exports = { geometryWorkers, GeometryWorker, GeometryWorkerPool, GeometryStepError };
