/**
 * Geometry steps of the slice pipeline: source conversion, preprocessing and preview.
 */

const fs = require('node:fs');
const path = require('node:path');
const { EXTENSIONS } = require('../../config/constants');
const { extractFirstSupportedFromZip, assertSafeModelContainer } = require('./zip');

/**
 * Attach the height alias used by the stats module.
 * @param {{z: number}} metrics Worker metrics.
 * @returns {{x: number, y: number, z: number, height_mm: number, volume_mm3: number, surface_area_mm2: number, is_watertight: boolean, triangle_count: number}} Model info.
 */
function toModelInfo(metrics) {
    return { ...metrics, height_mm: metrics.z };
}

/**
 * Turn an upload into a normalized, build-plate-ready STL with metrics.
 * ZIP is unpacked, STEP/IGES is tessellated, meshes are loaded as they are. Geometry failures propagate
 * (fail-fast, no fallback).
 * @param {import('./geometry-worker').GeometryWorker} worker Geometry worker of this request.
 * @param {string} inputFile Uploaded file including its extension.
 * @param {{technology: 'FDM'|'SLA', autoOrient: boolean}} options Request options.
 * @param {string[]} filesCleanupList Temporary file collector.
 * @returns {Promise<{processableFile: string, modelInfo: ReturnType<typeof toModelInfo>}>} Prepared model.
 */
async function prepareModel(worker, inputFile, { technology, autoOrient }, filesCleanupList) {
    let sourceFile = inputFile;
    if (path.extname(sourceFile) === '.zip') {
        sourceFile = await extractFirstSupportedFromZip(sourceFile, filesCleanupList);
    }

    const extension = path.extname(sourceFile);
    if (extension === '.3mf') {
        await assertSafeModelContainer(sourceFile);
    }
    if (EXTENSIONS.cad.includes(extension)) {
        console.log('[INFO] Converting CAD to STL...');
        const convertedFile = `${sourceFile}.stl`;
        filesCleanupList.push(convertedFile);
        await worker.run('convertCad', { input: sourceFile, output: convertedFile });
        sourceFile = convertedFile;
    }

    console.log(`[INFO] Preprocessing model (${technology}, autoOrient=${autoOrient})...`);
    const processableFile = `${sourceFile}_pre.stl`;
    filesCleanupList.push(processableFile);
    const metrics = await worker.run('preprocess', {
        input: sourceFile,
        output: processableFile,
        technology,
        autoOrient,
        emptyIsUnknown: extension === '.stl'
    });
    return { processableFile, modelInfo: toModelInfo(metrics) };
}

/**
 * Scale and rotate a prepared model.
 * @param {import('./geometry-worker').GeometryWorker} worker Geometry worker of this request.
 * @param {string} inputPath Prepared STL path.
 * @param {{scale: {x: number, y: number, z: number}, rotationDeg: {x: number, y: number, z: number}}} plan Transform plan.
 * @param {string[]} filesCleanupList Temporary file collector.
 * @returns {Promise<{processableFile: string, modelInfo: ReturnType<typeof toModelInfo>}>} Transformed model.
 */
async function transformModel(worker, inputPath, { scale, rotationDeg }, filesCleanupList) {
    const processableFile = `${inputPath}_scaled.stl`;
    filesCleanupList.push(processableFile);
    const metrics = await worker.run('transform', {
        input: inputPath,
        output: processableFile,
        scale: [scale.x, scale.y, scale.z],
        rotate: [rotationDeg.x, rotationDeg.y, rotationDeg.z]
    });
    return { processableFile, modelInfo: toModelInfo(metrics) };
}

/**
 * Render an isometric PNG preview of the final (oriented + transformed) STL.
 * A preview failure never fails the slice: it is logged and reported as null.
 * @param {import('./geometry-worker').GeometryWorker} worker Geometry worker of this request.
 * @param {string} processableFile Final STL path that is sent to the slicer.
 * @param {string[]} filesCleanupList Temporary file collector.
 * @returns {Promise<{format: 'png', width: number, height: number, data_base64: string} | null>} Preview payload.
 */
async function renderPreview(worker, processableFile, filesCleanupList) {
    const previewPath = `${processableFile}_preview.png`;
    filesCleanupList.push(previewPath);
    try {
        const { format, width, height } = await worker.run('preview', { input: processableFile, output: previewPath });
        const data = await fs.promises.readFile(previewPath);
        return { format, width, height, data_base64: data.toString('base64') };
    } catch (err) {
        console.warn(`[WARN] Preview rendering failed, continuing without preview: ${err.message}`);
        return null;
    }
}

module.exports = { prepareModel, transformModel, renderPreview };
