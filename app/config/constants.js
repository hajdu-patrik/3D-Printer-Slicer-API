/**
 * Shared runtime constants for slicing limits, supported extensions, and API port.
 */

/**
 * Shared numeric/string defaults for environment-backed runtime behavior.
 */
const DEFAULTS = {
    PORT: 3000,
    JSON_BODY_LIMIT: '1mb',
    FORM_BODY_LIMIT: '1mb',
    MAX_UPLOAD_BYTES: 500 * 1024 * 1024,
    MAX_UPLOAD_FIELDS: 100,
    MAX_UPLOAD_FIELD_BYTES: 64 * 1024,
    MAX_UPLOAD_FIELD_DEPTH: 5,
    MAX_LOG_OUTPUT: 4000,
    SLICE_COMMAND_TIMEOUT_MS: 600000,
    SLICE_TIMEOUT_MINUTES: 10,
    SLICE_RATE_LIMIT_WINDOW_MS: 60_000,
    SLICE_RATE_LIMIT_MAX_REQUESTS: 3,
    SLICE_RATE_LIMIT_BURST_CAPACITY: 5,
    ADMIN_RATE_LIMIT_WINDOW_MS: 60_000,
    ADMIN_RATE_LIMIT_MAX_REQUESTS: 30,
    MAX_SLICE_QUEUE_LENGTH: 100,
    MAX_SLICE_QUEUE_PER_IP: 5,
    MAX_SLICE_QUEUE_WAIT_MS: 300000,
    MAX_CONCURRENT_SLICES: 1,
    PYTHON_WARM_WORKERS: 1,
    MAX_ZIP_ENTRIES: 500,
    MAX_ZIP_UNCOMPRESSED_BYTES: 500 * 1024 * 1024,
    DEFAULT_LAYER_HEIGHT: 0.2,
    DEFAULT_INFIL_PERCENT: 20,
    DEFAULT_FDM_MATERIAL: 'PLA',
    DEFAULT_SLA_MATERIAL: 'Standard',
    SLA_MIN_LAYER_HEIGHT_MM: 0.025,
    SLA_BASE_TIME_SECONDS: 120,
    SLA_SECONDS_PER_LAYER: 11,
    ORCA_DEFAULT_MACHINE_PROFILE: 'Bambu_P1S_0.4_nozzle.json'
};

/**
 * Layer-height presets by engine/technology.
 */
const LAYER_HEIGHTS = {
    PRUSA: [0.025, 0.05, 0.1, 0.2, 0.3],
    ORCA: [0.1, 0.2, 0.3],
    BY_TECHNOLOGY: {
        SLA: [0.025, 0.05],
        FDM: [0.1, 0.2, 0.3]
    }
};

/**
 * Orca default process-profile mapping by layer height.
 * Keys are normalized to one decimal place.
 */
const ORCA_PROCESS_PROFILE_BY_LAYER = {
    '0.1': 'FDM_0.1mm.json',
    '0.2': 'FDM_0.2mm.json',
    '0.3': 'FDM_0.3mm.json'
};

/**
 * Default fallback pricing matrix in HUF/hour.
 * @type {{FDM: Record<string, number>, SLA: Record<string, number>}}
 */
const DEFAULT_PRICING = {
    FDM: { PLA: 800, ABS: 800, PETG: 900, TPU: 900 },
    SLA: { Standard: 1800, 'ABS-Like': 1800, Flexible: 2400 },
    // Optional: HUF per gram (FDM) / per ml (SLA); empty = material cost 0.
    materialCost: { FDM: {}, SLA: {} },
    // Optional: flat HUF per order by technology.
    setupFee: { FDM: 0, SLA: 0 }
};

/**
 * Maximum printable build volumes in millimeters by technology.
 * @type {{FDM: {x: number, y: number, z: number}, SLA: {x: number, y: number, z: number}}}
 */
const MAX_BUILD_VOLUMES = {
    FDM: { x: 256, y: 256, z: 256 },
    SLA: { x: 120, y: 120, z: 150 }
};

/**
 * Minimum printable build volumes in millimeters by technology.
 * These are conservative safety defaults and can be overridden by profile metadata.
 * @type {{FDM: {x: number, y: number, z: number}, SLA: {x: number, y: number, z: number}}}
 */
const MIN_BUILD_VOLUMES = {
    FDM: { x: 1, y: 1, z: 1 },
    SLA: { x: 1, y: 1, z: 1 }
};

/**
 * Accepted file extensions grouped by processing pipeline.
 * @type {{mesh: string[], cad: string[], archive: string[]}}
 */
const EXTENSIONS = {
    mesh: ['.stl', '.obj', '.3mf', '.ply'],
    cad: ['.stp', '.step', '.igs', '.iges'],
    archive: ['.zip']
};

/** Formats that describe a model themselves (everything except archives). */
const MODEL_EXTENSIONS = new Set([...EXTENSIONS.mesh, ...EXTENSIONS.cad]);

/** Every accepted upload format. */
const UPLOAD_EXTENSIONS = new Set([...MODEL_EXTENSIONS, ...EXTENSIONS.archive]);

/** Generated print files served by the admin endpoints. */
const OUTPUT_EXTENSIONS = new Set(['.gcode', '.sl1']);

/**
 * Resolve HTTP port from environment with range validation.
 * @returns {number} Validated HTTP port.
 */
function resolvePort() {
    const parsed = Number.parseInt(process.env.PORT || `${DEFAULTS.PORT}`, 10);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : DEFAULTS.PORT;
}

/**
 * HTTP port used by the Express API.
 * @type {number}
 */
const PORT = resolvePort();

module.exports = {
    DEFAULTS,
    LAYER_HEIGHTS,
    ORCA_PROCESS_PROFILE_BY_LAYER,
    DEFAULT_PRICING,
    MAX_BUILD_VOLUMES,
    MIN_BUILD_VOLUMES,
    EXTENSIONS,
    MODEL_EXTENSIONS,
    UPLOAD_EXTENSIONS,
    OUTPUT_EXTENSIONS,
    PORT
};
