/**
 * API server bootstrap: configuration checks, startup and graceful shutdown.
 */

require('dotenv').config({ quiet: true });
const { PORT } = require('./config/constants');
const { ensureRequiredDirectories } = require('./config/paths');
const { createApp } = require('./app');
const { loadPricingFromDisk } = require('./services/pricing.service');
const { startOutputRetention } = require('./services/output-retention.service');
const { geometryWorkers } = require('./services/slice/geometry-worker');
const { getQueueStatus } = require('./services/slice/queue');

/** Value shipped in .env.example. */
const EXAMPLE_ADMIN_API_KEY = 'exampleKEY-6.7.';
/** Stays below the 30 s stop grace period of docker-compose.yml. */
const SHUTDOWN_TIMEOUT_MS = 25_000;
const SHUTDOWN_POLL_MS = 100;

const adminApiKey = (process.env.ADMIN_API_KEY || '').trim();
if (!adminApiKey) {
    console.error('[SECURITY] ADMIN_API_KEY is missing. Refusing to start server.');
    process.exit(1);
}
if (adminApiKey === EXAMPLE_ADMIN_API_KEY) {
    console.warn('[SECURITY] ADMIN_API_KEY still has the public example value. Set your own key in .env.');
}

ensureRequiredDirectories();
loadPricingFromDisk();

const server = createApp().listen(PORT, (err) => {
    if (err) {
        console.error(`[STARTUP] Could not listen on port ${PORT}: ${err.message}`);
        process.exit(1);
    }
    console.log(`FDM and SLA Slicer Engine running on port ${PORT}`);
    console.log(`Swagger Docs available at http://localhost:${PORT}/docs`);
    startOutputRetention();
    geometryWorkers.refill();
});

/**
 * Stop accepting requests, let running requests and async jobs finish and exit.
 * @param {string} signal Received signal.
 * @returns {void}
 */
function shutdown(signal) {
    console.log(`[SHUTDOWN] ${signal} received, finishing running work...`);
    geometryWorkers.close();
    setTimeout(() => process.exit(0), SHUTDOWN_TIMEOUT_MS).unref();
    server.close(() => {
        // Async jobs hold no connection, so the queue has to be watched as well.
        setInterval(() => {
            const { activeJobs, queueLength } = getQueueStatus();
            if (activeJobs + queueLength === 0) process.exit(0);
        }, SHUTDOWN_POLL_MS);
    });
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
