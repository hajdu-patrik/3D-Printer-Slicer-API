'use strict';

process.env.PYTHON_EXECUTABLE = process.execPath;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The service must never reach the real configs/pricing.json.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pricing-'));
const file = path.join(dir, 'pricing.json');
const paths = require('../../app/config/paths');
paths.PRICING_FILE = file;
const pricing = require('../../app/services/pricing.service');

test.beforeEach(() => {
    for (const name of fs.readdirSync(dir)) fs.rmSync(path.join(dir, name), { recursive: true });
    pricing.loadPricingFromDisk();
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a deleted default material stays deleted after a restart until it is created again', () => {
    pricing.removeMaterial('FDM', 'ABS');
    pricing.savePricingToDisk();
    pricing.loadPricingFromDisk();
    assert.equal(pricing.findMaterialKey('FDM', 'abs'), null);
    assert.equal(pricing.findMaterialKey('FDM', 'PLA'), 'PLA');
    assert.equal('removedMaterials' in pricing.getPricing(), false, 'the public answer keeps its shape');

    pricing.updateMaterialPrice('FDM', 'abs', 950);
    pricing.savePricingToDisk();
    pricing.loadPricingFromDisk();
    assert.equal(pricing.getRate('FDM', 'ABS'), 950);
    assert.equal('removedMaterials' in JSON.parse(fs.readFileSync(file, 'utf8')), false);
});

test('a stored price wins over the default in any letter case, missing defaults are still added', () => {
    fs.writeFileSync(file, JSON.stringify({ FDM: { pla: 1234 } }));
    pricing.loadPricingFromDisk();
    assert.equal(pricing.getRate('FDM', 'PLA'), 1234);
    assert.deepEqual(Object.keys(pricing.getPricing().FDM).filter((key) => /pla/i.test(key)), ['pla']);
    assert.ok(pricing.findMaterialKey('FDM', 'PETG'));
});

test('an invalid pricing file is kept under another name', () => {
    const broken = '{"FDM":{"PLA":1234},}';
    fs.writeFileSync(file, broken);
    pricing.loadPricingFromDisk();
    const backup = fs.readdirSync(dir).find((name) => name.startsWith('pricing.json.invalid-'));
    assert.equal(fs.readFileSync(path.join(dir, backup), 'utf8'), broken);
    assert.equal(pricing.getRate('FDM', 'PLA'), 800);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).FDM.PLA, 800);
});

test('a change that cannot be saved does not take effect', () => {
    pricing.removeMaterial('SLA', 'Flexible');
    assert.equal(pricing.savePricingToDisk(), true);

    fs.rmSync(file);
    fs.mkdirSync(path.join(file, 'blocks-the-rename'), { recursive: true });
    pricing.updateMaterialPrice('FDM', 'PLA', 5000);
    pricing.setSetupFee('FDM', 777);
    assert.equal(pricing.savePricingToDisk(), false);
    assert.deepEqual([pricing.getRate('FDM', 'PLA'), pricing.getSetupFee('FDM')], [800, 0]);
    assert.equal(pricing.findMaterialKey('SLA', 'Flexible'), null);
});
