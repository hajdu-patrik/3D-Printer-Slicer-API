'use strict';

process.env.PYTHON_EXECUTABLE = process.execPath;
process.env.ADMIN_API_KEY = 'unit-test-key';
process.env.ADMIN_CORS_ALLOWED_ORIGINS = 'https://admin.example';
process.env.SLICE_RATE_LIMIT_BURST_CAPACITY = '1000';
process.env.MAX_UPLOAD_BYTES = '1000';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { createApp } = require('../../app/app');
const { HELP_FILES_DIR } = require('../../app/config/paths');

const ADMIN = { 'x-api-key': 'unit-test-key' };
let server;
let baseUrl;

test.before(async () => {
    fs.mkdirSync(HELP_FILES_DIR, { recursive: true });
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const request = (path, options) => fetch(baseUrl + path, options);

async function upload(form, path = '/prusa/slice') {
    const response = await request(path, { method: 'POST', body: form });
    return { status: response.status, body: await response.json() };
}

function modelForm(fields = {}, name = 'cube.stl', content = 'solid') {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append('choosenFile', new Blob([content]), name);
    return form;
}

test('admin routes need the exact key', async () => {
    for (const headers of [{}, { 'x-api-key': '' }, { 'x-api-key': 'unit-test-kez' }, { 'x-api-key': 'unit-test-key2' }]) {
        assert.equal((await request('/admin/output-files', { headers })).status, 401);
    }
    assert.equal((await request('/admin/output-files', { headers: ADMIN })).status, 200);
});

test('the admin origin allowlist holds for every spelling of the path', async () => {
    for (const path of ['/admin/output-files', '/ADMIN/output-files', '/Admin/Output-Files/']) {
        const response = await request(path, { headers: { ...ADMIN, origin: 'https://evil.example' } });
        assert.equal(response.status, 403, path);
        assert.equal((await response.json()).errorCode, 'ADMIN_CORS_ORIGIN_NOT_ALLOWED');
    }
    const allowed = await request('/admin/output-files', { headers: { ...ADMIN, origin: 'https://admin.example' } });
    assert.equal(allowed.status, 200);
    assert.equal((await request('/health', { headers: { origin: 'https://any.example' } })).status, 200);
});

test('admin downloads cannot leave the output directory', async () => {
    for (const name of ['..%2F..%2Fpackage.json', '..%2Fconfigs%2Fpricing.json', '%2Fetc%2Fpasswd', '..%5Cx.gcode', '..%2Fx.gcode', 'x%00.gcode', '.env']) {
        const response = await request(`/admin/download/${name}`, { headers: ADMIN });
        assert.ok([400, 404].includes(response.status), `${name} -> ${response.status}`);
        assert.equal((await response.json()).success, false);
    }
});

test('request ids are echoed only when short and printable', async () => {
    const idOf = async (value) => (await request('/health', { headers: { 'x-request-id': value } })).headers.get('x-request-id');
    assert.equal(await idOf('trace-1.a:b_c'), 'trace-1.a:b_c');
    assert.match(await idOf('x'.repeat(500)), /^[0-9a-f-]{36}$/);
    assert.match(await idOf('a b"<script>'), /^[0-9a-f-]{36}$/);
});

test('no page allows inline or foreign scripts', async () => {
    for (const path of ['/health', '/docs/', '/openapi.json']) {
        const policy = (await request(path)).headers.get('content-security-policy');
        const scripts = policy.split(';').find((rule) => rule.trim().startsWith('script-src '));
        assert.equal(scripts.trim(), "script-src 'self'", path);
    }
    const html = await (await request('/docs/')).text();
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/);
});

test('upload limits answer with stable error codes', async () => {
    assert.equal((await upload(modelForm({}, 'x.exe'))).body.errorCode, 'UNSUPPORTED_FILE_FORMAT');
    const large = await upload(modelForm({}, 'x.stl', 'x'.repeat(1001)));
    assert.deepEqual([large.status, large.body.errorCode], [413, 'UPLOADED_FILE_TOO_LARGE']);

    const twoFiles = modelForm();
    twoFiles.append('choosenFile', new Blob(['solid']), 'second.stl');
    const second = await upload(twoFiles);
    assert.deepEqual([second.status, second.body.errorCode], [400, 'UNEXPECTED_FILE_FIELD']);

    const manyFields = await upload(modelForm(Object.fromEntries(Array.from({ length: 110 }, (_, i) => [`f${i}`, 'x']))));
    assert.deepEqual([manyFields.status, manyFields.body.errorCode], [400, 'UPLOAD_ERROR']);
    const longField = await upload(modelForm({ material: 'x'.repeat(70_000) }));
    assert.deepEqual([longField.status, longField.body.errorCode], [400, 'UPLOAD_ERROR']);
});

test('a malformed multipart body is a client error', async () => {
    const response = await request('/prusa/slice', {
        method: 'POST',
        headers: { 'content-type': 'multipart/form-data; boundary=abc' },
        body: '--abc\r\nContent-Disposition: form-data; name="choosenFile"; filename="a.stl"\r\n\r\nsolid'
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).errorCode, 'UPLOAD_ERROR');
});

test('an unused second file input does not break the upload', async () => {
    for (const position of ['before', 'after']) {
        const empty = '--abc\r\nContent-Disposition: form-data; name="photo"; filename=""\r\nContent-Type: application/octet-stream\r\n\r\n\r\n';
        const model = '--abc\r\nContent-Disposition: form-data; name="choosenFile"; filename="a.stl"\r\n\r\nsolid\r\n'
            + '--abc\r\nContent-Disposition: form-data; name="quantity"\r\n\r\n0\r\n';
        const response = await request('/prusa/slice', {
            method: 'POST',
            headers: { 'content-type': 'multipart/form-data; boundary=abc' },
            body: `${position === 'before' ? empty + model : model + empty}--abc--\r\n`
        });
        assert.equal((await response.json()).errorCode, 'INVALID_QUANTITY', position);
    }
});

test('huge array indexes in field names are refused before the parser walks them', async () => {
    for (const index of ['4294967294', '0004294967294', '101']) {
        const startedAt = Date.now();
        const { status, body } = await upload(modelForm({ [`a[${index}]`]: '1', 'a[k]': '1' }));
        assert.deepEqual([status, body.errorCode], [400, 'UPLOAD_ERROR'], index);
        assert.ok(Date.now() - startedAt < 1000);
    }
    assert.equal((await upload(modelForm({ 'a[100]': '1', 'a[k]': '1', quantity: '0' }))).body.errorCode, 'INVALID_QUANTITY');
});

test('repeated and nested option fields are rejected, never silently ignored', async () => {
    const expected = {
        material: /^INVALID_MATERIAL/,
        quantity: /^INVALID_QUANTITY$/,
        autoOrient: /^INVALID_AUTO_ORIENT$/,
        includePreview: /^INVALID_INCLUDE_PREVIEW$/,
        scalePercent: /^INVALID_SIZE_OPTIONS$/,
        targetSizeX: /^INVALID_SIZE_OPTIONS$/,
        rotationX: /^INVALID_ROTATION/
    };
    for (const [name, errorCode] of Object.entries(expected)) {
        const repeated = modelForm({ [name]: '1' });
        repeated.append(name, '1');
        for (const form of [repeated, modelForm({ [`${name}[x]`]: '1' }), modelForm({ [`${name}[]`]: '1' })]) {
            const { status, body } = await upload(form);
            assert.equal(status, 400, name);
            assert.match(body.errorCode, errorCode, name);
        }
    }
    assert.equal((await upload(modelForm({ 'layerHeight[x]': '0.2' }))).body.errorCode, 'INVALID_LAYER_HEIGHT');
    assert.equal((await upload(modelForm({ 'infill[x]': '20', quantity: '0' }))).body.errorCode, 'INVALID_QUANTITY');
    assert.equal((await upload(modelForm({ printerProfile: '../../../etc/passwd' }))).status, 400);
});

test('an unknown profile is reported directly or through the job status', async () => {
    const form = () => modelForm({ layerHeight: '0.2', material: 'PLA', printerProfile: 'nope.ini' });
    const direct = await upload(form());
    assert.deepEqual([direct.status, direct.body.errorCode], [400, 'PROFILE_NOT_FOUND']);

    const submitted = await upload(form(), '/prusa/slice/jobs');
    assert.equal(submitted.status, 202);
    const job = await (await request(submitted.body.statusUrl)).json();
    assert.equal(job.status, 'failed');
    assert.deepEqual(job.error, { status: 400, body: direct.body });
});

test('job submission rejects invalid requests synchronously', async () => {
    const { status, body } = await upload(modelForm({ quantity: '-1' }), '/orca/slice/jobs');
    assert.deepEqual([status, body.errorCode], [400, 'INVALID_QUANTITY']);
    const missing = await upload(new FormData(), '/prusa/slice/jobs');
    assert.deepEqual([missing.status, missing.body.errorCode], [400, 'NO_FILE_UPLOADED']);
});

test('rejected uploads leave no temporary files behind', () => {
    const recent = fs.readdirSync(HELP_FILES_DIR).filter((name) => /^[0-9a-f]{32}/.test(name));
    assert.deepEqual(recent, []);
});
