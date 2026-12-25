/**
 * File-system backed pricing repository.
 */

const fs = require('node:fs');
const path = require('node:path');

/**
 * @typedef {{FDM: Record<string, number>, SLA: Record<string, number>}} PricingMap
 */

class PricingRepository {
    /**
     * @param {{filePath: string}} options Repository options.
     */
    constructor(options) {
        this.filePath = options.filePath;
    }

    /**
     * Check whether a pricing file has been stored.
     * @returns {boolean} True when the file exists.
     */
    exists() {
        return fs.existsSync(this.filePath);
    }

    /**
     * Read the stored pricing payload. Normalization is the catalog's job.
     * @returns {Record<string, unknown>} Parsed payload.
     */
    read() {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (!parsed || typeof parsed !== 'object') throw new Error('Invalid pricing payload');
        return parsed;
    }

    /**
     * Keep a file with invalid content under another name, so custom prices are not lost.
     * @param {Error & {code?: string}} reason Error of read(); a file system error leaves the file alone.
     * @returns {boolean} True when the original path is free for a new file.
     */
    setAsideInvalid(reason) {
        if (reason.code) return false;
        const backupPath = `${this.filePath}.invalid-${Date.now()}`;
        try {
            fs.renameSync(this.filePath, backupPath);
            console.error(`[PRICING UPDATE] The invalid pricing file was kept as ${backupPath}.`);
            return true;
        } catch (err) {
            console.error(`[PRICING UPDATE] Could not rename the invalid pricing file: ${err.message}`);
            return false;
        }
    }

    /**
     * Store the pricing payload atomically (temp file in the same directory, then rename).
     * @param {PricingMap} pricing Pricing payload.
     * @returns {void}
     */
    write(pricing) {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        const tempFile = `${this.filePath}.${process.pid}.tmp`;
        try {
            fs.writeFileSync(tempFile, JSON.stringify(pricing, null, 2));
            fs.renameSync(tempFile, this.filePath);
        } catch (err) {
            fs.rmSync(tempFile, { force: true });
            throw err;
        }
    }
}

module.exports = {
    PricingRepository
};
