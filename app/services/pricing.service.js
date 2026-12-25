/**
 * Pricing service facade for loading, persisting, and querying material hourly rates.
 */

const { PRICING_FILE } = require('../config/paths');
const { DEFAULT_PRICING } = require('../config/constants');
const { PricingRepository } = require('./pricing/repository');
const { PricingCatalog } = require('./pricing/catalog');

const pricingRepository = new PricingRepository({ filePath: PRICING_FILE });
const pricingCatalog = new PricingCatalog(DEFAULT_PRICING);
/** Last loaded or saved state; a change that cannot be saved falls back to it. */
let persistedPricing = pricingCatalog.toStored();
/** The stored file could not be read, so it may hold prices that are not in memory. */
let storedFileUnreadable = false;

/**
 * Persist current in-memory pricing to disk. When that fails the unsaved change is undone.
 * @returns {boolean} True when save succeeds, otherwise false.
 */
function savePricingToDisk() {
    try {
        const stored = pricingCatalog.toStored();
        if (storedFileUnreadable) pricingRepository.setAside();
        storedFileUnreadable = false;
        pricingRepository.write(stored);
        persistedPricing = stored;
        return true;
    } catch (err) {
        console.error(`[PRICING UPDATE] Failed to save pricing file (${PRICING_FILE}): ${err.message}`);
        pricingCatalog.setPricing(persistedPricing);
        return false;
    }
}

/**
 * Load pricing configuration from disk and merge it with defaults.
 * A missing file is created from the defaults. An unreadable one stays in place, so it can be corrected;
 * the first price change keeps it under another name.
 * @returns {void}
 */
function loadPricingFromDisk() {
    pricingCatalog.resetToDefault();
    const fileExists = pricingRepository.exists();
    storedFileUnreadable = false;
    if (fileExists) {
        try {
            pricingCatalog.setPricing(pricingRepository.read());
        } catch (err) {
            storedFileUnreadable = true;
            console.error(`[PRICING UPDATE] ${PRICING_FILE} is unreadable, DEFAULT PRICES are used. Correct the file and restart. Reason: ${err.message}`);
        }
    }
    persistedPricing = pricingCatalog.toStored();
    if (!fileExists && savePricingToDisk()) {
        console.log(`[PRICING UPDATE] Default pricing created at ${PRICING_FILE}.`);
    }
}

/**
 * Get current pricing object.
 * @returns {{FDM: Record<string, number>, SLA: Record<string, number>}}
 */
function getPricing() {
    return pricingCatalog.getPricing();
}

/**
 * Normalize and validate technology key.
 * @param {string} value Raw technology value.
 * @returns {'FDM' | 'SLA' | null} Normalized technology or null when invalid.
 */
function normalizeTechnology(value) {
    return pricingCatalog.normalizeTechnology(value);
}

/**
 * Normalize material identifier for case-insensitive comparisons.
 * @param {string} value Raw material label.
 * @returns {string} Canonical normalized token.
 */
function normalizeMaterialToken(value) {
    return pricingCatalog.normalizeMaterialToken(value);
}

/**
 * Resolve material key case-insensitively from pricing map.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @param {string} materialParam Material name from request.
 * @returns {string | null} Existing material key or null when not found.
 */
function findMaterialKey(technology, materialParam) {
    return pricingCatalog.findMaterialKey(technology, materialParam);
}

/**
 * Resolve where a material exists across technology maps.
 * @param {string} materialParam Material name.
 * @returns {'FDM' | 'SLA' | 'BOTH' | null} Resolved technology scope.
 */
function resolveMaterialTechnology(materialParam) {
    return pricingCatalog.resolveMaterialTechnology(materialParam);
}

/**
 * Check whether a material exists under selected technology.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @param {string} materialParam Material name.
 * @returns {boolean} True when material is configured for the selected technology.
 */
function isMaterialValidForTechnology(technology, materialParam) {
    return pricingCatalog.isMaterialValidForTechnology(technology, materialParam);
}

/**
 * Return currently configured material keys for selected technology.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @returns {string[]} Material key list.
 */
function getAllowedMaterialsForTechnology(technology) {
    return pricingCatalog.getAllowedMaterialsForTechnology(technology);
}

/**
 * Create or update material price for selected technology.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @param {string} materialParam Material key from request.
 * @param {number} price Hourly price in HUF.
 * @returns {string} Final material key that was updated.
 */
function updateMaterialPrice(technology, materialParam, price) {
    return pricingCatalog.updateMaterialPrice(technology, materialParam, price);
}

/**
 * Remove a material from pricing map.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @param {string} materialKey Material key to remove.
 * @returns {void}
 */
function removeMaterial(technology, materialKey) {
    pricingCatalog.removeMaterial(technology, materialKey);
}

/**
 * Get effective hourly rate for technology/material pair.
 * Falls back to technology default if material is missing.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @param {string} material Material key.
 * @returns {number} Hourly rate in HUF.
 */
function getRate(technology, material) {
    return pricingCatalog.getRate(technology, material);
}

/**
 * Get material cost per unit (HUF/g FDM, HUF/ml SLA); 0 when unset.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @param {string} material Material key.
 * @returns {number} Cost per unit.
 */
function getMaterialCost(technology, material) {
    return pricingCatalog.getMaterialCost(technology, material);
}

/**
 * Set material cost per unit for an existing material key.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @param {string} materialKey Material key.
 * @param {number} value Cost per unit in HUF.
 * @returns {void}
 */
function setMaterialCost(technology, materialKey, value) {
    pricingCatalog.setMaterialCost(technology, materialKey, value);
}

/**
 * Remove material cost entry.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @param {string} materialKey Material key.
 * @returns {void}
 */
function clearMaterialCost(technology, materialKey) {
    pricingCatalog.clearMaterialCost(technology, materialKey);
}

/**
 * Get flat setup fee for technology.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @returns {number} Setup fee in HUF.
 */
function getSetupFee(technology) {
    return pricingCatalog.getSetupFee(technology);
}

/**
 * Set flat setup fee for technology.
 * @param {'FDM' | 'SLA'} technology Technology namespace.
 * @param {number} value Setup fee in HUF.
 * @returns {void}
 */
function setSetupFee(technology, value) {
    pricingCatalog.setSetupFee(technology, value);
}

module.exports = {
    getMaterialCost,
    setMaterialCost,
    clearMaterialCost,
    getSetupFee,
    setSetupFee,
    loadPricingFromDisk,
    savePricingToDisk,
    getPricing,
    normalizeTechnology,
    normalizeMaterialToken,
    findMaterialKey,
    resolveMaterialTechnology,
    isMaterialValidForTechnology,
    getAllowedMaterialsForTechnology,
    updateMaterialPrice,
    removeMaterial,
    getRate
};
