'use strict';

process.env.PYTHON_EXECUTABLE = process.execPath;
process.env.ADMIN_API_KEY = process.env.ADMIN_API_KEY || 'unit-test-key';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { TokenBucketRateLimiter, FixedWindowRateLimiter } = require('../../app/middleware/rateLimit');
const { buildOutputFilename } = require('../../app/services/slice/common');
const { RequestError, toErrorResult } = require('../../app/services/slice/errors');
const { runCommand } = require('../../app/services/slice/command');
const { buildChildEnv } = require('../../app/utils/child-process');
const { toClientKey } = require('../../app/utils/client-ip');
const { parsePositiveInt, parseNonNegativeInt, parseTimerMs, parseCsv } = require('../../app/utils/env');
const { toLogValue } = require('../../app/utils/logger');

const APP_ROOT = path.resolve(__dirname, '..', '..', 'app');

test('per-client keys group an IPv6 /64 network and keep IPv4 addresses', () => {
    assert.equal(toClientKey('203.0.113.7'), '203.0.113.7');
    assert.equal(toClientKey('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
    assert.equal(toClientKey('2001:db8:1:2::9'), '2001:db8:1:2::/64');
    assert.equal(toClientKey('2001:0db8:0001:0002::a%eth0'), '2001:db8:1:2::/64');
    assert.notEqual(toClientKey('2001:db8:1:3::9'), toClientKey('2001:db8:1:2::9'));
    assert.equal(toClientKey('::1'), '0:0:0:0::/64');
    assert.equal(toClientKey('unknown'), 'unknown');
});

test('token bucket forgets recovered clients and keeps throttled ones', () => {
    const limiter = new TokenBucketRateLimiter({ windowMs: 60_000, maxRequests: 3, burstCapacity: 5 });
    for (let i = 0; i < 5; i += 1) assert.equal(limiter.allow('a', 0).allowed, true);
    const denied = limiter.allow('a', 0);
    assert.equal(denied.allowed, false);
    assert.ok(denied.retryAfterSeconds >= 1);
    limiter.prune(60_000);
    assert.equal(limiter.buckets.size, 1);
    limiter.prune(101_000);
    assert.equal(limiter.buckets.size, 0);
});

test('fixed window forgets expired clients', () => {
    const limiter = new FixedWindowRateLimiter({ windowMs: 1000, maxRequests: 1 });
    assert.equal(limiter.allow('a', 0).allowed, true);
    assert.equal(limiter.allow('a', 500).allowed, false);
    limiter.prune(1001);
    assert.equal(limiter.buckets.size, 0);
});

test('child processes get only the allowlisted environment', async () => {
    const env = buildChildEnv({ PATH: '/bin', ADMIN_API_KEY: 'secret', NODE_OPTIONS: '--x', HOME: '/h' });
    assert.deepEqual(env, { PATH: '/bin', HOME: '/h' });
    const { stdout } = await runCommand(process.execPath, ['-p', 'process.env.ADMIN_API_KEY']);
    assert.equal(stdout.trim(), 'undefined');
});

test('output names are bounded, sanitized and unique', () => {
    const name = buildOutputFilename(`${'x'.repeat(300)}.stl`, 'FDM');
    assert.ok(name.length < 150);
    assert.match(buildOutputFilename('../../etc/pass wd.stl', 'SLA'), /^[A-Za-z0-9-]+-output-\d+-[0-9a-f]{8}\.sl1$/);
    assert.notEqual(buildOutputFilename('a.stl', 'FDM'), buildOutputFilename('a.stl', 'FDM'));
});

test('log values stay on one line', () => {
    assert.equal(toLogValue('a\r\n[SECURITY] forged\u001b[31m'), 'a??[SECURITY] forged?[31m');
    assert.equal(toLogValue('x'.repeat(1000)).length, 200);
    assert.equal(toLogValue(undefined), '');
});

test('environment helpers fall back on unusable values', () => {
    assert.deepEqual([parsePositiveInt('5', 1), parsePositiveInt('0', 1), parsePositiveInt('x', 1), parsePositiveInt(undefined, 1)], [5, 1, 1, 1]);
    assert.deepEqual([parseNonNegativeInt('0', 1), parseNonNegativeInt('-1', 1)], [0, 1]);
    assert.deepEqual([parseTimerMs('250', 1), parseTimerMs('99999999999', 1), parseTimerMs('-1', 7)], [250, 2 ** 31 - 1, 7]);
    assert.deepEqual(parseCsv(' a, ,b '), ['a', 'b']);
});

test('pipeline failures map to stable codes without internal details', () => {
    const codeOf = (fields) => toErrorResult(Object.assign(new Error('internal /app/path'), fields), 'x').body;
    assert.equal(codeOf({ killed: true }).errorCode, 'FILE_PROCESSING_TIMEOUT');
    assert.equal(codeOf({ code: 'INVALID_SOURCE_GEOMETRY' }).errorCode, 'INVALID_SOURCE_GEOMETRY');
    assert.equal(codeOf({ code: 'INVALID_SOURCE_ARCHIVE' }).errorCode, 'INVALID_SOURCE_ARCHIVE');
    assert.equal(codeOf({ stderr: 'Process not compatible with printer.' }).errorCode, 'ORCA_PROFILE_INCOMPATIBLE');
    assert.equal(codeOf({ stderr: 'Unknown file format. Input file must have ...' }).errorCode, 'UNSUPPORTED_FILE_FORMAT');
    for (const stderr of [
        'Nothing to be sliced, Either the print is empty or no object is fully inside the print volume before apply.',
        'While the object itself fits the build volume, its last layer exceeds the maximum build volume height.'
    ]) assert.equal(codeOf({ stderr }).errorCode, 'MODEL_OUT_OF_PRINTER_BOUNDS');
    const outOfMemory = [
        { code: 'MODEL_MEMORY_LIMIT_EXCEEDED' }, { signal: 'SIGKILL', killed: false }, { stderr: "what():  std::bad_alloc" },
        { code: 'INVALID_SOURCE_GEOMETRY', stderr: 'std::bad_alloc' }
    ];
    for (const failure of outOfMemory) assert.equal(codeOf(failure).errorCode, 'MODEL_MEMORY_LIMIT_EXCEEDED');
    assert.equal(toErrorResult(Object.assign(new Error('x'), outOfMemory[0]), 'x').status, 422);
    assert.equal(codeOf({ killed: true, signal: 'SIGKILL' }).errorCode, 'FILE_PROCESSING_TIMEOUT');
    const unknown = codeOf({ stderr: 'segfault at 0x0' });
    assert.equal(unknown.errorCode, 'INTERNAL_PROCESSING_ERROR');
    assert.doesNotMatch(JSON.stringify(unknown), /internal|segfault|\/app/);

    const direct = new RequestError(422, 'X', 'message', { extra: 1 });
    assert.deepEqual(toErrorResult(direct, 'x').body, { success: false, error: 'message', errorCode: 'X', extra: 1 });
});

test('the server refuses to start without a usable admin key', () => {
    for (const key of ['', '   ']) {
        const { status, stderr } = spawnSync(process.execPath, [path.join(APP_ROOT, 'server.js')], {
            env: { ...process.env, ADMIN_API_KEY: key, PORT: '0' }, encoding: 'utf8', timeout: 20_000
        });
        assert.equal(status, 1);
        assert.match(stderr, /ADMIN_API_KEY is missing/);
    }
});

test('every JavaScript file of the app is loadable', () => {
    const files = fs.readdirSync(APP_ROOT, { recursive: true })
        .filter((file) => file.endsWith('.js') && file !== 'server.js');
    assert.ok(files.length > 20);
    for (const file of files) require(path.join(APP_ROOT, file));
});
