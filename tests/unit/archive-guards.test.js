'use strict';

process.env.MAX_ZIP_ENTRIES = '3';
process.env.MAX_ZIP_UNCOMPRESSED_BYTES = '100000';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { finished } = require('node:stream/promises');
const { ZipArchive } = require('archiver');

const { ArchiveError, extractFirstSupportedFromZip } = require('../../app/services/slice/zip');

let dir;
test.beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-')); });
test.afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

async function createZip(entries, name = 'upload.zip') {
    const zipPath = path.join(dir, name);
    const archive = new ZipArchive();
    const output = fs.createWriteStream(zipPath);
    archive.pipe(output);
    for (const [entryName, content] of Object.entries(entries)) archive.append(content, { name: entryName });
    await Promise.all([archive.finalize(), finished(output)]);
    return zipPath;
}

/** Overwrite the declared uncompressed size in the central directory. */
function forgeDeclaredSize(zipPath, size) {
    const data = fs.readFileSync(zipPath);
    data.writeUInt32LE(size, data.indexOf('PK\x01\x02', 0, 'latin1') + 24);
    fs.writeFileSync(zipPath, data);
}

const rejects = (promise, code, message) => assert.rejects(promise, (err) => (
    err instanceof ArchiveError && err.code === code && message.test(err.message)
));

test('the extracted file takes only a lowercase extension from the archive', async () => {
    const zipPath = await createZip({ 'nested dir/My Part (1).StP': 'ISO-10303-21;' });
    const cleanup = [];
    const extracted = await extractFirstSupportedFromZip(zipPath, cleanup);
    assert.equal(extracted, `${zipPath}_model.stp`);
    assert.equal(fs.readFileSync(extracted, 'utf8'), 'ISO-10303-21;');
    assert.deepEqual(cleanup, [extracted]);
});

test('an over-long entry name does not break extraction', async () => {
    const zipPath = await createZip({ [`${'x'.repeat(400)}.stl`]: 'solid' });
    assert.equal(await extractFirstSupportedFromZip(zipPath, []), `${zipPath}_model.stl`);
});

test('an archive full of folders is rejected without reading it', async () => {
    const folders = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`d${i}/`, '']));
    const promise = extractFirstSupportedFromZip(await createZip({ ...folders, 'a.stl': '1' }), []);
    await rejects(promise, 'INVALID_SOURCE_ARCHIVE', /too many entries/);
});

test('archives without exactly one model file are rejected', async () => {
    const unpack = async (entries) => extractFirstSupportedFromZip(await createZip(entries), []);
    await rejects(unpack({ 'a.stl': '1', 'b.stl': '2' }), 'INVALID_SOURCE_ARCHIVE', /exactly one/);
    await rejects(unpack({ 'a.stl': '1', 'readme.txt': '2' }), 'INVALID_SOURCE_ARCHIVE', /unsupported file type/);
    await rejects(unpack({ 'inner.zip': '1' }), 'INVALID_SOURCE_ARCHIVE', /unsupported file type/);
    await rejects(unpack({ 'a/': '' }), 'INVALID_SOURCE_ARCHIVE', /exactly one/);
});

test('entry count and size limits apply to ZIP uploads', async () => {
    const many = Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [`${name}.stl`, name]));
    await rejects(extractFirstSupportedFromZip(await createZip(many), []), 'INVALID_SOURCE_ARCHIVE', /too many files/);
    const big = await createZip({ 'a.stl': Buffer.alloc(100_001) });
    await rejects(extractFirstSupportedFromZip(big, []), 'INVALID_SOURCE_ARCHIVE', /exceeds allowed limit/);
});

test('a forged declared size does not bypass the size limit', async () => {
    const zipPath = await createZip({ 'a.stl': Buffer.alloc(5_000_000) });
    forgeDeclaredSize(zipPath, 10);
    await rejects(extractFirstSupportedFromZip(zipPath, []), 'INVALID_SOURCE_ARCHIVE', /Unreadable ZIP archive/);
});

test('a file that is not a ZIP is rejected as an archive error', async () => {
    const zipPath = path.join(dir, 'broken.zip');
    fs.writeFileSync(zipPath, 'not a zip');
    await rejects(extractFirstSupportedFromZip(zipPath, []), 'INVALID_SOURCE_ARCHIVE', /Unreadable ZIP archive/);
});

test('a failed system call during extraction is not reported as a bad archive', async () => {
    const zipPath = await createZip({ 'a.stl': 'solid' });
    fs.writeFileSync(`${zipPath}_model.stl`, 'already there');
    await assert.rejects(extractFirstSupportedFromZip(zipPath, []), (err) => err.code === 'EEXIST');
});
