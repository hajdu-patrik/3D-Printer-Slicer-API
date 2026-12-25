/**
 * Express application: security headers, CORS, request ids, documentation and API routes.
 */

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { randomUUID } = require('node:crypto');
const swaggerUi = require('swagger-ui-express');
const createSwaggerDocument = require('./docs/swagger-docs');
const pricingRoutes = require('./routes/pricing.routes');
const sliceRoutes = require('./routes/slice.routes');
const systemRoutes = require('./routes/system.routes');
const errorHandler = require('./middleware/errorHandler');
const { DEFAULTS } = require('./config/constants');
const { getPricing } = require('./services/pricing.service');
const { parseCsv } = require('./utils/env');
const { toLogValue } = require('./utils/logger');

const REQUEST_ID_PATTERN = /^[\w.:=/+@-]{1,128}$/;

const SWAGGER_UI_OPTIONS = {
    swaggerOptions: {
        url: '/openapi.json',
        docExpansion: 'none',
        operationsSorter: 'method',
        defaultModelsExpandDepth: -1
    },
    customCss: '.parameters-col_description .parameter__in { display: none !important; }'
};

/**
 * Resolve Express trust proxy setting from environment.
 * TRUST_PROXY must be explicitly set to `true` to trust forwarded headers.
 * @returns {false | string[]} Trusted proxy ranges or false.
 */
function resolveTrustProxySetting() {
    if (process.env.TRUST_PROXY !== 'true') return false;

    const trustedCidrs = parseCsv(process.env.TRUST_PROXY_CIDRS);
    if (trustedCidrs.length > 0) return trustedCidrs;

    console.warn('[SECURITY] TRUST_PROXY=true but TRUST_PROXY_CIDRS is empty; disabling proxy trust.');
    return false;
}

/**
 * Create the CORS options resolver: public routes allow every origin, admin routes only allowlisted ones.
 * @param {string[]} adminAllowedOrigins Origins allowed on /admin/*.
 * @returns {import('cors').CorsOptionsDelegate} Options resolver.
 */
function createCorsResolver(adminAllowedOrigins) {
    return (req, callback) => {
        const origin = req.headers.origin;
        // Express matches routes case-insensitively, so this check has to do the same.
        const isAdminRoute = /^\/admin(?:\/|$)/i.test(req.path);

        if (isAdminRoute && origin && !adminAllowedOrigins.includes(origin)) {
            callback(Object.assign(new Error('Admin CORS origin is not allowed.'), {
                code: 'ADMIN_CORS_ORIGIN_NOT_ALLOWED'
            }));
            return;
        }
        callback(null, { origin: true });
    };
}

/**
 * Attach a request id for log correlation. A client-supplied id is kept only when it is short and printable.
 * @param {import('express').Request} req Express request.
 * @param {import('express').Response} res Express response.
 * @param {import('express').NextFunction} next Next middleware.
 * @returns {void}
 */
function attachRequestId(req, res, next) {
    const supplied = req.header('x-request-id') || '';
    req.requestId = REQUEST_ID_PATTERN.test(supplied) ? supplied : randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    next();
}

/**
 * Apply no-cache headers to documentation responses.
 * @param {import('express').Request} req Express request.
 * @param {import('express').Response} res Express response.
 * @param {import('express').NextFunction} next Next middleware.
 * @returns {void}
 */
function disableCaching(req, res, next) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
}

/**
 * Build the configured Express application.
 * @returns {import('express').Express} Application without a listening socket.
 */
function createApp() {
    const app = express();
    app.set('trust proxy', resolveTrustProxySetting());

    // The default policy blocks inline scripts everywhere; Swagger UI only needs its own files.
    app.use(helmet());
    app.use(cors(createCorsResolver(parseCsv(process.env.ADMIN_CORS_ALLOWED_ORIGINS))));
    app.use(attachRequestId);
    app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || DEFAULTS.JSON_BODY_LIMIT }));
    app.use(express.urlencoded({ extended: false, limit: process.env.FORM_BODY_LIMIT || DEFAULTS.FORM_BODY_LIMIT }));

    app.get('/openapi.json', disableCaching, (req, res) => {
        res.status(200).json(createSwaggerDocument(getPricing()));
    });
    app.use('/docs', swaggerUi.serve, disableCaching, swaggerUi.setup(undefined, SWAGGER_UI_OPTIONS));
    app.get('/', (req, res) => res.redirect('/docs'));

    app.use(pricingRoutes);
    app.use(sliceRoutes);
    app.use(systemRoutes);

    app.all('/*splat', (req, res) => {
        console.warn(`[ROUTING] Unknown or invalid request: ${req.method} ${toLogValue(req.originalUrl)}`);
        return res.status(404).json({
            success: false,
            error: 'Route not found.',
            errorCode: 'ROUTE_NOT_FOUND'
        });
    });

    app.use(errorHandler);
    return app;
}

module.exports = { createApp };
