/**
 * Slicer profile resolution, build-volume parsing, and runtime profile generation.
 */

const fs = require('node:fs');
const path = require('node:path');
const {
    DEFAULTS,
    ORCA_PROCESS_PROFILE_BY_LAYER,
    MAX_BUILD_VOLUMES,
    MIN_BUILD_VOLUMES
} = require('../../config/constants');
const { PRUSA_CONFIGS_DIR, ORCA_CONFIGS_DIR } = require('../../config/paths');
const { parseNumberLike } = require('./value-parsers');
const { roundToThree } = require('./common');

/**
 * Resolve Orca process profile filename from explicit override, env, or defaults.
 * @param {number|string} layerKey Requested layer key.
 * @param {string | null} [explicitProfile=null] Optional explicit process profile.
 * @returns {string} Resolved Orca process profile filename.
 */
function resolveOrcaProcessProfileName(layerKey, explicitProfile = null) {
    if (explicitProfile) return explicitProfile;

    const normalizedLayerKey = Number.parseFloat(layerKey).toFixed(1).replace('.', '_');
    const envKey = `ORCA_PROCESS_PROFILE_${normalizedLayerKey}`;
    const fromEnv = String(process.env[envKey] || '').trim();
    if (fromEnv) return fromEnv;

    const fallback = ORCA_PROCESS_PROFILE_BY_LAYER[Number.parseFloat(layerKey).toFixed(1)];
    if (fallback) return fallback;

    return `FDM_${Number.parseFloat(layerKey).toFixed(1)}mm.json`;
}

/**
 * Resolve Orca machine profile path from override/env/default.
 * @param {{orcaMachineProfile?: string | null}} [profileOverrides={}] Optional profile overrides.
 * @returns {string} Absolute Orca machine profile path.
 */
function resolveOrcaMachineConfigPath(profileOverrides = {}) {
    const requested = String(profileOverrides.orcaMachineProfile || '').trim();
    const configured = String(process.env.ORCA_MACHINE_PROFILE || '').trim();
    const profileName = requested || configured || DEFAULTS.ORCA_DEFAULT_MACHINE_PROFILE;
    return path.join(ORCA_CONFIGS_DIR, profileName);
}

/**
 * Parse planar coordinate list into rectangular X/Y dimensions.
 * @param {unknown[]} rawPoints Planar point list.
 * @returns {{x: number, y: number, centerX: number, centerY: number} | null} Parsed planar dimensions and center, or null.
 */
function parsePlanarCoordinates(rawPoints) {
    if (!Array.isArray(rawPoints) || rawPoints.length === 0) return null;

    const coords = [];
    for (const point of rawPoints) {
        if (typeof point !== 'string' && typeof point !== 'number' && typeof point !== 'bigint') continue;
        const match = /(-?\d+(?:\.\d+)?)x(-?\d+(?:\.\d+)?)/i.exec(String(point).trim());
        if (!match) continue;

        const x = Number.parseFloat(match[1]);
        const y = Number.parseFloat(match[2]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        coords.push({ x, y });
    }

    if (coords.length < 2) return null;

    const xValues = coords.map((item) => item.x);
    const yValues = coords.map((item) => item.y);

    const minX = Math.min(...xValues);
    const maxX = Math.max(...xValues);
    const minY = Math.min(...yValues);
    const maxY = Math.max(...yValues);

    const width = maxX - minX;
    const depth = maxY - minY;
    if (width <= 0 || depth <= 0) return null;

    return { x: width, y: depth, centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2 };
}

/**
 * Parse INI text into a key map (keys in lower case, comments ignored).
 * @param {string} content INI text.
 * @returns {Record<string, string>} Key-value map.
 */
function parseIniKeyValues(content) {
    const map = {};
    const lines = content.split(/\r?\n/);

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
        const separatorIndex = trimmed.indexOf('=');
        if (separatorIndex < 0) continue;

        const key = trimmed.slice(0, separatorIndex).trim();
        const value = trimmed.slice(separatorIndex + 1).trim();
        if (!key) continue;
        map[key.toLowerCase()] = value;
    }

    return map;
}

/**
 * Read an INI file into a key map.
 * @param {string} filePath INI file path.
 * @returns {Record<string, string>} Key-value map.
 */
function readIniKeyValues(filePath) {
    return parseIniKeyValues(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Build default min/max build-volume limits for technology.
 * @param {string} profilePath Source profile path.
 * @param {'FDM'|'SLA'} technology Active technology.
 * @returns {{min: {x: number, y: number, z: number}, max: {x: number, y: number, z: number}, sourceProfile: string}} Default limit object.
 */
function createDefaultBuildVolumeLimits(profilePath, technology) {
    const defaultMax = MAX_BUILD_VOLUMES[technology] || MAX_BUILD_VOLUMES.FDM;
    const defaultMin = MIN_BUILD_VOLUMES[technology] || MIN_BUILD_VOLUMES.FDM;
    return {
        min: { ...defaultMin },
        max: { ...defaultMax },
        sourceProfile: path.basename(profilePath)
    };
}

/**
 * Assign axis value only when finite and positive.
 * @param {{x?: number, y?: number, z?: number}} target Mutable target object.
 * @param {'x'|'y'|'z'} axis Axis key.
 * @param {number | null} value Candidate value.
 * @returns {void}
 */
function assignPositiveAxisValue(target, axis, value) {
    if (Number.isFinite(value) && value > 0) {
        target[axis] = value;
    }
}

/**
 * Apply axis values from generic object onto target bounds.
 * @param {{x?: number, y?: number, z?: number}} target Mutable target object.
 * @param {Record<string, unknown> | null | undefined} sourceObject Source object.
 * @returns {void}
 */
function applyAxisValuesFromObject(target, sourceObject) {
    if (!sourceObject || typeof sourceObject !== 'object') return;

    assignPositiveAxisValue(target, 'x', parseNumberLike(sourceObject.x));
    assignPositiveAxisValue(target, 'y', parseNumberLike(sourceObject.y));
    assignPositiveAxisValue(target, 'z', parseNumberLike(sourceObject.z));
}

/**
 * Apply axis values from INI map using configured key mapping.
 * @param {{x?: number, y?: number, z?: number}} target Mutable target object.
 * @param {Record<string, string>} iniMap INI key/value map.
 * @param {{x: string, y: string, z: string}} keyMap Axis-to-INI-key mapping.
 * @returns {void}
 */
function applyAxisValuesFromIniMap(target, iniMap, keyMap) {
    assignPositiveAxisValue(target, 'x', parseNumberLike(iniMap[keyMap.x]));
    assignPositiveAxisValue(target, 'y', parseNumberLike(iniMap[keyMap.y]));
    assignPositiveAxisValue(target, 'z', parseNumberLike(iniMap[keyMap.z]));
}

/**
 * Parse build-volume limits from Orca machine profile JSON.
 * @param {string} machineConfigPath Orca machine profile path.
 * @param {'FDM'|'SLA'} technology Active technology.
 * @returns {{min: {x: number, y: number, z: number}, max: {x: number, y: number, z: number}, sourceProfile: string}} Parsed limits.
 */
function parseDimensionLimitsFromOrcaMachineProfile(machineConfigPath, technology) {
    const limits = createDefaultBuildVolumeLimits(machineConfigPath, technology);

    if (!machineConfigPath || !fs.existsSync(machineConfigPath)) return limits;

    const profileData = JSON.parse(fs.readFileSync(machineConfigPath, 'utf8'));
    const printableArea = parsePlanarCoordinates(profileData.printable_area);
    if (printableArea) {
        limits.max.x = printableArea.x;
        limits.max.y = printableArea.y;
    }

    assignPositiveAxisValue(limits.max, 'z', parseNumberLike(profileData.printable_height));
    applyAxisValuesFromObject(limits.min, profileData.min_printable_size);
    applyAxisValuesFromObject(limits.max, profileData.max_printable_size);

    return limits;
}

/**
 * Parse build-volume limits from Prusa INI profile.
 * @param {string} configPath Prusa profile path.
 * @param {'FDM'|'SLA'} technology Active technology.
 * @returns {{min: {x: number, y: number, z: number}, max: {x: number, y: number, z: number}, sourceProfile: string}} Parsed limits.
 */
function parseDimensionLimitsFromPrusaProfile(configPath, technology) {
    const limits = createDefaultBuildVolumeLimits(configPath, technology);

    if (!configPath || !fs.existsSync(configPath)) return limits;

    const iniMap = readIniKeyValues(configPath);
    const bedShapeRaw = iniMap.bed_shape;
    if (bedShapeRaw) {
        const bedShape = parsePlanarCoordinates(String(bedShapeRaw).split(','));
        if (bedShape) {
            limits.max.x = bedShape.x;
            limits.max.y = bedShape.y;
        }
    }

    assignPositiveAxisValue(
        limits.max,
        'z',
        parseNumberLike(iniMap.max_print_height || iniMap.printable_height || iniMap.print_height)
    );

    applyAxisValuesFromIniMap(limits.min, iniMap, {
        x: 'min_print_size_x',
        y: 'min_print_size_y',
        z: 'min_print_size_z'
    });
    applyAxisValuesFromIniMap(limits.max, iniMap, {
        x: 'max_print_size_x',
        y: 'max_print_size_y',
        z: 'max_print_size_z'
    });

    return limits;
}

/**
 * Validate model dimensions against configured printer limits.
 * @param {{x: number|string, y: number|string, z: number|string}} modelInfo Model dimension payload.
 * @param {{min: {x: number, y: number, z: number}, max: {x: number, y: number, z: number}, sourceProfile: string}} buildVolumeLimits Printer limits.
 * @returns {{isValid: true, dimensions: {x: number, y: number, z: number}} | {isValid: false, dimensions: {x: number, y: number, z: number}, tooSmall: string[], tooLarge: string[]}} Validation result.
 */
function validateModelDimensionsAgainstLimits(modelInfo, buildVolumeLimits) {
    const dimensions = {
        x: Number.parseFloat(modelInfo.x) || 0,
        y: Number.parseFloat(modelInfo.y) || 0,
        z: Number.parseFloat(modelInfo.z) || 0
    };

    const axes = ['x', 'y', 'z'];
    const tooSmall = [];
    const tooLarge = [];

    for (const axis of axes) {
        if (dimensions[axis] > 0 && dimensions[axis] < buildVolumeLimits.min[axis]) {
            tooSmall.push(`${axis.toUpperCase()}: ${roundToThree(dimensions[axis])}mm < ${roundToThree(buildVolumeLimits.min[axis])}mm`);
        }

        if (dimensions[axis] > buildVolumeLimits.max[axis]) {
            tooLarge.push(`${axis.toUpperCase()}: ${roundToThree(dimensions[axis])}mm > ${roundToThree(buildVolumeLimits.max[axis])}mm`);
        }
    }

    if (tooSmall.length === 0 && tooLarge.length === 0) {
        return {
            isValid: true,
            dimensions
        };
    }

    return {
        isValid: false,
        dimensions,
        tooSmall,
        tooLarge
    };
}

/**
 * Create temporary Orca process profile with runtime overrides.
 * @param {string} baseProcessProfilePath Source process profile path.
 * @param {number} layerHeight Requested layer height.
 * @param {string} infillPercentage Infill override.
 * @param {string} runtimeProfilePath Target path.
 * @returns {void}
 */
function writeOrcaRuntimeProfile(baseProcessProfilePath, layerHeight, infillPercentage, runtimeProfilePath) {
    const profileData = JSON.parse(fs.readFileSync(baseProcessProfilePath, 'utf8'));
    profileData.layer_height = `${layerHeight}`;
    profileData.sparse_infill_density = infillPercentage;
    profileData.layer_gcode = 'G92 E0';
    profileData.use_relative_e_distances = '0';

    fs.writeFileSync(runtimeProfilePath, JSON.stringify(profileData, null, 4));
}

/**
 * Insert or replace INI key value pair in textual INI content.
 * @param {string} content Original INI content.
 * @param {string} key INI key to update.
 * @param {string} value INI value to set.
 * @returns {string} Updated INI content.
 */
function upsertIniKey(content, key, value) {
    const escapedKey = key.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
    const keyPattern = new RegExp(String.raw`^\s*${escapedKey}\s*=`);
    const lines = String(content || '').split(/\r\n|\n|\r/);

    while (lines.length > 0 && lines.at(-1) === '') {
        lines.pop();
    }

    let replaced = false;
    const updatedLines = lines.map((line) => {
        if (!replaced && keyPattern.test(line)) {
            replaced = true;
            return `${key} = ${value}`;
        }
        return line;
    });

    if (!replaced) {
        updatedLines.push(`${key} = ${value}`);
    }

    return `${updatedLines.join('\n')}\n`;
}

/**
 * Resolve Prusa bed center (mm) from the profile bed_shape.
 * @param {string} configPath Prusa profile path.
 * @returns {{x: number, y: number} | null} Bed center or null when bed_shape is missing/unparsable.
 */
function resolvePrusaBedCenter(configPath) {
    if (!configPath || !fs.existsSync(configPath)) return null;

    const bedShapeRaw = readIniKeyValues(configPath).bed_shape;
    if (!bedShapeRaw) return null;

    const bedShape = parsePlanarCoordinates(String(bedShapeRaw).split(','));
    return bedShape ? { x: bedShape.centerX, y: bedShape.centerY } : null;
}

/** PrusaSlicer patterns that work at 100 % density; it refuses every other one with an error. */
const SOLID_FILL_PATTERNS = new Set([
    'rectilinear', 'alignedrectilinear', 'monotonic', 'monotoniclines', 'concentric',
    'hilbertcurve', 'archimedeanchords', 'octagramspiral'
]);
const MATERIAL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const PRINTER_PREFIX_PATTERN = /^([A-Za-z0-9]+)_(?:FDM|SLA)_/;

/**
 * Derive the printer prefix from a printer-specific base profile name (e.g. `MK4_FDM_0.2mm.ini` -> `MK4`).
 * The default profiles (`FDM_0.2mm.ini`, `SLA_0.05mm.ini`) have no prefix.
 * @param {string | null | undefined} baseConfigPath Base profile path.
 * @returns {string | null} Printer prefix or null.
 */
function resolvePrinterProfilePrefix(baseConfigPath) {
    const match = PRINTER_PREFIX_PATTERN.exec(path.basename(String(baseConfigPath || '')));
    return match ? match[1] : null;
}

/**
 * List a directory; a missing one is empty.
 * @param {string} directory Directory path.
 * @returns {string[]} File names.
 */
function listFileNames(directory) {
    return fs.existsSync(directory) ? fs.readdirSync(directory) : [];
}

/**
 * Resolve optional material overlay file for engine/technology/material.
 * Printer-specific overlays (`<PRINTER>_<tech>_<material>...`) are preferred when a printer prefix is given.
 * SLA overlays may be layer-specific (`SLA_<material>_<layer>mm.ini`) and are preferred over `SLA_<material>.ini`.
 * Material names are matched in any letter case, as in the request validation.
 * Unknown or unsafe material names resolve to null (base profile unchanged).
 * @param {'prusa'|'orca'} engine Slicer engine key.
 * @param {'FDM'|'SLA'} technology Active technology.
 * @param {string | null | undefined} material Requested material.
 * @param {number | string} [layerHeight] Requested layer height.
 * @param {string | null} [printerPrefix=null] Printer prefix from resolvePrinterProfilePrefix.
 * @returns {string | null} Absolute overlay path or null.
 */
function resolveMaterialOverlayPath(engine, technology, material, layerHeight, printerPrefix = null) {
    const name = String(material || '').trim();
    if (!MATERIAL_NAME_PATTERN.test(name)) return null;

    const baseDir = path.join(engine === 'orca' ? ORCA_CONFIGS_DIR : PRUSA_CONFIGS_DIR, 'materials');
    const extension = engine === 'orca' ? 'json' : 'ini';
    const hasLayer = layerHeight !== undefined && layerHeight !== null && Number.isFinite(Number.parseFloat(layerHeight));
    const prefixes = printerPrefix && MATERIAL_NAME_PATTERN.test(printerPrefix) ? [`${printerPrefix}_`, ''] : [''];
    const candidates = [];
    for (const prefix of prefixes) {
        if (hasLayer) candidates.push(`${prefix}${technology}_${name}_${layerHeight}mm.${extension}`);
        candidates.push(`${prefix}${technology}_${name}.${extension}`);
    }

    const fileNames = listFileNames(baseDir);
    for (const candidate of candidates) {
        const fileName = fileNames.includes(candidate)
            ? candidate
            : fileNames.find((existing) => existing.toLowerCase() === candidate.toLowerCase());
        if (fileName) return path.join(baseDir, fileName);
    }
    return null;
}

/**
 * Create temporary Prusa runtime profile with request-time overrides.
 * @param {string} baseConfigPath Source profile path.
 * @param {'FDM'|'SLA'} technology Active technology.
 * @param {number} layerHeight Requested layer height.
 * @param {string} infillPercentage Infill override.
 * @param {string | null} overlayPath Material overlay merged into the profile, if any.
 * @param {string} runtimeProfilePath Target path.
 * @returns {void}
 */
function writePrusaRuntimeProfile(baseConfigPath, technology, layerHeight, infillPercentage, overlayPath, runtimeProfilePath) {
    let iniContent = fs.readFileSync(baseConfigPath, 'utf8');

    if (overlayPath) {
        for (const [key, value] of Object.entries(readIniKeyValues(overlayPath))) {
            iniContent = upsertIniKey(iniContent, key, value);
        }
    }

    iniContent = upsertIniKey(iniContent, 'layer_height', `${layerHeight}`);

    if (technology === 'FDM') {
        iniContent = upsertIniKey(iniContent, 'fill_density', infillPercentage);
        if (infillPercentage === '100%' && !SOLID_FILL_PATTERNS.has(parseIniKeyValues(iniContent).fill_pattern)) {
            iniContent = upsertIniKey(iniContent, 'fill_pattern', 'rectilinear');
        }
    }

    fs.writeFileSync(runtimeProfilePath, iniContent);
}

module.exports = {
    resolveOrcaProcessProfileName,
    parseDimensionLimitsFromOrcaMachineProfile,
    parseDimensionLimitsFromPrusaProfile,
    resolveOrcaMachineConfigPath,
    resolvePrusaBedCenter,
    resolveMaterialOverlayPath,
    resolvePrinterProfilePrefix,
    validateModelDimensionsAgainstLimits,
    writeOrcaRuntimeProfile,
    writePrusaRuntimeProfile
};
