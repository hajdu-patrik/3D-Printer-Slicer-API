/**
 * Slicer engine strategies.
 *
 * Every engine exposes the same interface, so the pipeline never branches on the engine name:
 *   key, executable, forcedTechnology
 *   resolveProfiles(options)                -> profile files used by the request
 *   resolveBuildVolumeLimits(profiles, technology)
 *   describeProfiles(profiles)              -> `profiles` block of the API response
 *   prepareRun({ options, profiles, tempBase, outputPath, filesCleanupList })
 *                                           -> { args, collectOutput }
 */

const fs = require('node:fs');
const path = require('node:path');
const { OUTPUT_DIR, PRUSA_CONFIGS_DIR, ORCA_CONFIGS_DIR } = require('../../config/paths');
const { createIsolatedOutputDir, moveSingleGcodeFile } = require('./common');
const { RequestError } = require('./errors');
const {
    parseDimensionLimitsFromOrcaMachineProfile,
    parseDimensionLimitsFromPrusaProfile,
    resolveMaterialOverlayPath,
    resolveOrcaMachineConfigPath,
    resolveOrcaProcessProfileName,
    resolvePrinterProfilePrefix,
    resolvePrusaBedCenter,
    writeOrcaRuntimeProfile,
    writePrusaRuntimeProfile
} = require('./profiles');

/**
 * @typedef {object} SliceProfiles
 * @property {string} baseConfigFile Prusa profile or Orca process profile.
 * @property {string | null} machineConfigFile Orca machine profile.
 * @property {string | null} materialConfigFile Material overlay, null when the material has none.
 */

/** Used when a profile exposes no parsable bed_shape (PrusaSlicer's own 200x200 default bed). */
const DEFAULT_PRUSA_BED_CENTER = Object.freeze({ x: 100, y: 100 });

/**
 * Fail the request when a selected profile does not exist.
 * @param {string} filePath Profile path.
 * @param {string} label Text used in the error message.
 * @returns {string} The same path.
 */
function requireProfile(filePath, label) {
    if (!fs.existsSync(filePath)) {
        throw new RequestError(400, 'PROFILE_NOT_FOUND', `${label} not found: ${path.basename(filePath)}`);
    }
    return filePath;
}

/**
 * Build PrusaSlicer CLI arguments (without the model path).
 * @param {{technology: 'FDM'|'SLA', configFile: string, outputPath: string, infillPercentage: string, bedCenter: {x: number, y: number} | null}} input Command input.
 * @returns {string[]} CLI argument array.
 */
function buildPrusaArgs({ technology, configFile, outputPath, infillPercentage, bedCenter }) {
    const center = bedCenter || DEFAULT_PRUSA_BED_CENTER;
    const args = ['--load', configFile, '--center', `${center.x},${center.y}`];

    if (technology === 'SLA') {
        return [...args, '--export-sla', '--output', outputPath];
    }
    // At 100 % only the runtime profile sets the density: PrusaSlicer checks the option without the fill pattern of the profile.
    const density = infillPercentage === '100%' ? [] : ['--fill-density', infillPercentage];
    return [
        ...args,
        '--support-material', '--support-material-auto',
        '--gcode-flavor', 'marlin', '--export-gcode', '--output', outputPath, ...density
    ];
}

/**
 * Build OrcaSlicer CLI arguments (without the model path).
 * @param {{machineConfigFile: string, processConfigFile: string, materialConfigFile: string | null, outputDir: string}} input Command input.
 * @returns {string[]} CLI argument array.
 */
function buildOrcaArgs({ machineConfigFile, processConfigFile, materialConfigFile, outputDir }) {
    return [
        '--load-settings', `${machineConfigFile};${processConfigFile}`,
        ...(materialConfigFile ? ['--load-filaments', materialConfigFile] : []),
        // --orient 0: keep the orientation already optimized by orient.py (Orca would otherwise re-orient).
        // --arrange 1: still needed to place the model on the plate (non-3MF input is always arranged).
        '--arrange', '1', '--orient', '0', '--slice', '0', '--outputdir', outputDir
    ];
}

const prusaEngine = Object.freeze({
    key: 'prusa',
    executable: 'prusa-slicer',
    forcedTechnology: null,

    resolveProfiles({ technology, layerHeight, material, profileOverrides }) {
        const baseConfigFile = requireProfile(
            path.join(PRUSA_CONFIGS_DIR, profileOverrides.prusaProfile || `${technology}_${layerHeight}mm.ini`),
            'Selected profile file'
        );
        const printerPrefix = resolvePrinterProfilePrefix(baseConfigFile);
        return {
            baseConfigFile,
            machineConfigFile: null,
            materialConfigFile: resolveMaterialOverlayPath('prusa', technology, material, layerHeight, printerPrefix)
        };
    },

    resolveBuildVolumeLimits: ({ baseConfigFile }, technology) => (
        parseDimensionLimitsFromPrusaProfile(baseConfigFile, technology)
    ),

    describeProfiles: ({ baseConfigFile }) => ({ prusa_profile: path.basename(baseConfigFile) }),

    prepareRun({ options, profiles, tempBase, outputPath, filesCleanupList }) {
        const { technology, layerHeight, infillPercentage } = options;
        const configFile = `${tempBase}_runtime.ini`;
        filesCleanupList.push(configFile);
        writePrusaRuntimeProfile(
            profiles.baseConfigFile, technology, layerHeight, infillPercentage, profiles.materialConfigFile, configFile
        );
        return {
            args: buildPrusaArgs({
                technology,
                configFile,
                outputPath,
                infillPercentage,
                bedCenter: resolvePrusaBedCenter(profiles.baseConfigFile)
            }),
            collectOutput: () => {}
        };
    }
});

const orcaEngine = Object.freeze({
    key: 'orca',
    executable: 'orca-slicer',
    forcedTechnology: 'FDM',

    resolveProfiles({ technology, layerHeight, material, profileOverrides }) {
        const processProfile = resolveOrcaProcessProfileName(layerHeight, profileOverrides.orcaProcessProfile);
        return {
            baseConfigFile: requireProfile(path.join(ORCA_CONFIGS_DIR, processProfile), 'Selected profile file'),
            machineConfigFile: requireProfile(
                resolveOrcaMachineConfigPath(profileOverrides), 'Selected Orca machine profile'
            ),
            materialConfigFile: resolveMaterialOverlayPath('orca', technology, material)
        };
    },

    resolveBuildVolumeLimits: ({ machineConfigFile }, technology) => (
        parseDimensionLimitsFromOrcaMachineProfile(machineConfigFile, technology)
    ),

    describeProfiles: ({ baseConfigFile, machineConfigFile }) => ({
        machine_profile: path.basename(machineConfigFile),
        process_profile: path.basename(baseConfigFile)
    }),

    prepareRun({ options, profiles, tempBase, outputPath, filesCleanupList }) {
        const processConfigFile = `${tempBase}_runtime.json`;
        filesCleanupList.push(processConfigFile);
        writeOrcaRuntimeProfile(profiles.baseConfigFile, options.layerHeight, options.infillPercentage, processConfigFile);

        // Orca picks its own file name, so it writes into a directory of its own.
        const outputDir = createIsolatedOutputDir(OUTPUT_DIR);
        filesCleanupList.push(outputDir);
        return {
            args: buildOrcaArgs({
                machineConfigFile: profiles.machineConfigFile,
                processConfigFile,
                materialConfigFile: profiles.materialConfigFile,
                outputDir
            }),
            collectOutput: () => moveSingleGcodeFile(outputDir, outputPath)
        };
    }
});

/** @type {Readonly<Record<'prusa'|'orca', typeof prusaEngine | typeof orcaEngine>>} */
const ENGINES = Object.freeze({ prusa: prusaEngine, orca: orcaEngine });

module.exports = { ENGINES, buildPrusaArgs, buildOrcaArgs };
