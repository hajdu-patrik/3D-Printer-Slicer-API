'use strict';

process.env.PYTHON_EXECUTABLE = process.execPath;
process.env.ADMIN_API_KEY = process.env.ADMIN_API_KEY || 'unit-test-key';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { GeometryWorker, GeometryWorkerPool, GeometryStepError } = require('../../app/services/slice/geometry-worker');

const command = [process.execPath, path.join(__dirname, 'fixtures', 'fake-worker.js')];
const createWorker = (timeoutMs = 20_000) => new GeometryWorker({ command, timeoutMs });

test('a worker answers steps in order from one process and never sees the admin key', async (t) => {
    const worker = createWorker();
    t.after(() => worker.dispose());
    const first = await worker.run('echo', { a: 1 });
    const second = await worker.run('echo', { a: 2 });
    assert.deepEqual([first.args, second.args], [{ a: 1 }, { a: 2 }]);
    assert.equal(first.pid, second.pid);
    assert.ok(!first.env.includes('ADMIN_API_KEY'));
});

test('a worker runs one step at a time', async (t) => {
    const worker = createWorker();
    t.after(() => worker.dispose());
    const running = worker.run('echo', {});
    await assert.rejects(worker.run('echo', {}), GeometryStepError);
    await running;
});

test('a failed step carries its code and diagnostics, and the worker stays usable', async (t) => {
    const worker = createWorker();
    t.after(() => worker.dispose());
    await assert.rejects(worker.run('fail', {}), (err) => (
        err instanceof GeometryStepError && err.code === 'INVALID_SOURCE_GEOMETRY' && err.message === 'bad mesh'
    ));
    assert.equal((await worker.run('echo', { ok: 1 })).args.ok, 1);
});

test('a hanging step is killed at the timeout', async () => {
    const worker = createWorker(300);
    await assert.rejects(worker.run('hang', {}), (err) => err.killed === true);
    assert.equal(worker.alive, false);
    await assert.rejects(worker.run('echo', {}), /not running/);
});

test('only a worker killed from outside reports the signal', async () => {
    const killed = createWorker();
    const running = killed.run('hang', {});
    killed.child.kill('SIGKILL');
    await assert.rejects(running, (err) => err.signal === 'SIGKILL' && err.killed === false);

    const disposed = createWorker();
    const cancelled = disposed.run('hang', {});
    disposed.dispose();
    await assert.rejects(cancelled, (err) => err.signal === null);
});

test('a crashed worker or an unreadable reply rejects the step', async (t) => {
    await assert.rejects(createWorker().run('crash', {}), /exited unexpectedly \(code=3/);
    const worker = createWorker();
    t.after(() => worker.dispose());
    await assert.rejects(worker.run('garbage', {}), /unreadable reply/);
    await assert.rejects(worker.run('garbage', { text: 'null' }), /unreadable reply/);
});

test('an endless reply is cut off instead of being buffered', async () => {
    const worker = createWorker();
    await assert.rejects(worker.run('flood', {}), /reply is too long/);
    assert.equal(worker.alive, false);
});

test('a worker that cannot start rejects its steps instead of crashing the API', async () => {
    const worker = new GeometryWorker({ command: [path.join(__dirname, 'does-not-exist')], timeoutMs: 5000 });
    await assert.rejects(worker.run('echo', {}), GeometryStepError);
});

test('the pool hands out warm workers once and replaces them', async (t) => {
    const pool = new GeometryWorkerPool({ size: 1, createWorker });
    t.after(() => pool.close());
    pool.refill();
    const [warm] = pool.standby;

    const first = pool.acquire();
    assert.equal(first, warm);
    const second = pool.acquire();
    assert.notEqual(second, first);

    pool.release(first);
    pool.release(first);
    pool.release(second);
    assert.equal(first.alive, false);
    assert.equal(pool.standby.length, 1);
    assert.ok(![first, second].includes(pool.standby[0]));
});

test('the pool skips dead standby workers and starts nothing after close', () => {
    const pool = new GeometryWorkerPool({ size: 1, createWorker });
    pool.refill();
    pool.standby[0].dispose();
    const worker = pool.acquire();
    assert.equal(worker.alive, true);
    pool.close();
    pool.release(worker);
    assert.equal(pool.standby.length, 0);
});

test('a standby worker that cannot start does not affect the released request', () => {
    const pool = new GeometryWorkerPool({ size: 1, createWorker: () => { throw new Error('spawn ENOMEM'); } });
    let disposed = false;
    pool.release({ dispose: () => { disposed = true; } });
    assert.equal(disposed, true);
});
