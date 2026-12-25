/**
 * In-memory pricing catalog containing pricing domain logic.
 */

const { normalizeMaterialCostSection, normalizeSetupFeeSection } = require('./normalize');

/**
 * @typedef {{FDM: Record<string, number>, SLA: Record<string, number>, materialCost: {FDM: Record<string, number>, SLA: Record<string, number>}, setupFee: {FDM: number, SLA: number}}} PricingMap
 */

class PricingCatalog {
    /**
     * @param {PricingMap} defaultPricing Default pricing configuration.
     */
    constructor(defaultPricing) {
        this.defaultPricing = structuredClone(defaultPricing);
        this.defaultPricing.materialCost = normalizeMaterialCostSection(defaultPricing.materialCost);
        this.defaultPricing.setupFee = normalizeSetupFeeSection(defaultPricing.setupFee, { FDM: 0, SLA: 0 });
        this.resetToDefault();
    }

    /**
     * Defaults that still apply next to the stored materials: neither stored in any letter case nor deleted.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {Record<string, number> | undefined} stored Stored materials.
     * @returns {Record<string, number>} Remaining default materials.
     */
    remainingDefaults(technology, stored) {
        const taken = new Set(Object.keys(stored || {}).map((key) => this.normalizeMaterialToken(key)));
        return Object.fromEntries(Object.entries(this.defaultPricing[technology]).filter(([key]) => {
            const token = this.normalizeMaterialToken(key);
            return !taken.has(token) && !this.removed[technology].has(token);
        }));
    }

    /**
     * Replace in-memory pricing with defaults merged by payload.
     * @param {Partial<PricingMap> | Record<string, unknown>} pricingPayload Incoming pricing payload.
     * @returns {void}
     */
    setPricing(pricingPayload) {
        const fdmSource = pricingPayload?.FDM && typeof pricingPayload.FDM === 'object' ? pricingPayload.FDM : undefined;
        const slaSource = pricingPayload?.SLA && typeof pricingPayload.SLA === 'object' ? pricingPayload.SLA : undefined;
        const removedTokens = (names) => new Set(Array.isArray(names) ? names.map((name) => this.normalizeMaterialToken(name)) : []);

        this.removed = {
            FDM: removedTokens(pricingPayload?.removedMaterials?.FDM),
            SLA: removedTokens(pricingPayload?.removedMaterials?.SLA)
        };
        this.pricing = {
            FDM: { ...this.remainingDefaults('FDM', fdmSource), ...fdmSource },
            SLA: { ...this.remainingDefaults('SLA', slaSource), ...slaSource },
            materialCost: normalizeMaterialCostSection(pricingPayload?.materialCost),
            setupFee: normalizeSetupFeeSection(pricingPayload?.setupFee, this.defaultPricing.setupFee)
        };
    }

    /**
     * Reset in-memory pricing to defaults.
     * @returns {void}
     */
    resetToDefault() {
        this.pricing = structuredClone(this.defaultPricing);
        this.removed = { FDM: new Set(), SLA: new Set() };
    }

    /**
     * Get the payload to store. Deleted materials are listed, otherwise the defaults would bring them back.
     * @returns {PricingMap & {removedMaterials?: {FDM: string[], SLA: string[]}}} Payload for setPricing().
     */
    toStored() {
        const { FDM, SLA } = this.removed;
        if (FDM.size + SLA.size === 0) return this.getPricing();
        return { ...this.getPricing(), removedMaterials: { FDM: [...FDM], SLA: [...SLA] } };
    }

    /**
     * Get a defensive clone of current pricing.
     * @returns {PricingMap} Current pricing snapshot.
     */
    getPricing() {
        return structuredClone(this.pricing);
    }

    /**
     * Normalize and validate technology key.
     * @param {unknown} value Raw technology value.
     * @returns {'FDM' | 'SLA' | null} Normalized technology or null when invalid.
     */
    normalizeTechnology(value) {
        const normalized = String(value || '').toUpperCase();
        return normalized === 'FDM' || normalized === 'SLA' ? normalized : null;
    }

    /**
     * Normalize material identifier for case-insensitive comparisons.
     * @param {unknown} value Raw material label.
     * @returns {string} Canonical normalized token.
     */
    normalizeMaterialToken(value) {
        if (typeof value === 'string') {
            return value.trim().toUpperCase();
        }

        if (typeof value === 'number' || typeof value === 'boolean') {
            return `${value}`.trim().toUpperCase();
        }

        return '';
    }

    /**
     * Resolve material key case-insensitively from pricing map.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {unknown} materialParam Material name from request.
     * @returns {string | null} Existing material key or null when not found.
     */
    findMaterialKey(technology, materialParam) {
        const requested = this.normalizeMaterialToken(materialParam);
        return Object.keys(this.pricing[technology] || {}).find((key) => this.normalizeMaterialToken(key) === requested) || null;
    }

    /**
     * Resolve where a material exists across technology maps.
     * @param {unknown} materialParam Material name.
     * @returns {'FDM' | 'SLA' | 'BOTH' | null} Resolved technology scope.
     */
    resolveMaterialTechnology(materialParam) {
        const inFdm = Boolean(this.findMaterialKey('FDM', materialParam));
        const inSla = Boolean(this.findMaterialKey('SLA', materialParam));

        if (inFdm && inSla) return 'BOTH';
        if (inFdm) return 'FDM';
        if (inSla) return 'SLA';
        return null;
    }

    /**
     * Check whether a material exists under selected technology.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {unknown} materialParam Material name.
     * @returns {boolean} True when material is configured for the selected technology.
     */
    isMaterialValidForTechnology(technology, materialParam) {
        return Boolean(this.findMaterialKey(technology, materialParam));
    }

    /**
     * Return currently configured material keys for selected technology.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @returns {string[]} Material key list.
     */
    getAllowedMaterialsForTechnology(technology) {
        return Object.keys(this.pricing[technology] || {});
    }

    /**
     * Create or update material price for selected technology.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {unknown} materialParam Material key from request.
     * @param {number} price Hourly price in HUF.
     * @returns {string} Final material key that was updated.
     */
    updateMaterialPrice(technology, materialParam, price) {
        const existingMaterialKey = this.findMaterialKey(technology, materialParam);
        const materialKey = existingMaterialKey || this.normalizeMaterialToken(materialParam);
        this.pricing[technology][materialKey] = price;
        this.removed[technology].delete(this.normalizeMaterialToken(materialKey));
        return materialKey;
    }

    /**
     * Remove a material from pricing map.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {string} materialKey Material key to remove.
     * @returns {void}
     */
    removeMaterial(technology, materialKey) {
        delete this.pricing[technology][materialKey];
        this.removed[technology].add(this.normalizeMaterialToken(materialKey));
        this.clearMaterialCost(technology, materialKey);
    }

    /**
     * Find stored materialCost key case-insensitively.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {unknown} material Material label.
     * @returns {string | null} Stored key or null.
     */
    findMaterialCostKey(technology, material) {
        const requested = this.normalizeMaterialToken(material);
        return Object.keys(this.pricing.materialCost[technology] || {}).find((key) => this.normalizeMaterialToken(key) === requested) || null;
    }

    /**
     * Get material cost per unit (HUF/g for FDM, HUF/ml for SLA). 0 when not configured.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {unknown} material Material label.
     * @returns {number} Cost per unit in HUF.
     */
    getMaterialCost(technology, material) {
        const key = this.findMaterialCostKey(technology, material);
        return key ? this.pricing.materialCost[technology][key] : 0;
    }

    /**
     * Set material cost per unit. Value must already be validated by the caller.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {string} materialKey Canonical material key.
     * @param {number} value Cost per unit in HUF.
     * @returns {void}
     */
    setMaterialCost(technology, materialKey, value) {
        this.clearMaterialCost(technology, materialKey);
        this.pricing.materialCost[technology][materialKey] = value;
    }

    /**
     * Remove material cost entry for material, if any.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {unknown} material Material label.
     * @returns {void}
     */
    clearMaterialCost(technology, material) {
        const key = this.findMaterialCostKey(technology, material);
        if (key) delete this.pricing.materialCost[technology][key];
    }

    /**
     * Get flat setup fee for technology. 0 when not configured.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @returns {number} Setup fee in HUF.
     */
    getSetupFee(technology) {
        return this.pricing.setupFee[technology] || 0;
    }

    /**
     * Set flat setup fee. Value must already be validated by the caller.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {number} value Setup fee in HUF.
     * @returns {void}
     */
    setSetupFee(technology, value) {
        this.pricing.setupFee[technology] = value;
    }

    /**
     * Get effective hourly rate for technology/material pair.
     * Falls back to technology default if material is missing.
     * @param {'FDM' | 'SLA'} technology Technology namespace.
     * @param {unknown} material Material key.
     * @returns {number} Hourly rate in HUF.
     */
    getRate(technology, material) {
        const techPricing = this.pricing[technology] || {};
        const materialKey = this.findMaterialKey(technology, material);
        if (materialKey && Object.hasOwn(techPricing, materialKey)) {
            return techPricing[materialKey];
        }

        const firstRate = Object.values(techPricing).find((value) => Number.isFinite(value) && value > 0);
        if (firstRate) return firstRate;

        const fallbackPricing = this.defaultPricing[technology] || {};
        return Object.values(fallbackPricing).find((value) => Number.isFinite(value) && value > 0) || 0;
    }
}

module.exports = {
    PricingCatalog
};
