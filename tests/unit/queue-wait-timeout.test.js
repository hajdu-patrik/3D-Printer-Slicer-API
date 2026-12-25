'use strict';

process.env.MAX_CONCURRENT_SLICES = '1';
process.env.MAX_SLICE_QUEUE_PER_IP = '2';
process.env.MAX_SLICE_QUEUE_WAIT_MS = '80';

const test = require('node:test');
const assert = require('node:assert/strict');

const queue = require('../../app/services/slice/queue');

/** Occupy the only slot until the returned function is called. */
function blockSlot(queueKey) {
    let release;
    const done = queue.enqueueSliceJob(() => new Promise((resolve) => { release = resolve; }), { queueKey });
    return async () => { release('done'); return done; };
}

test('a job is rejected while it still waits, not when its turn comes', async () => {
    const release = blockSlot('A');
    let started = false;
    const waiting = queue.enqueueSliceJob(async () => { started = true; }, { queueKey: 'A' });
    await assert.rejects(waiting, (err) => err instanceof queue.SliceQueueTimeoutError && err.status === 503);

    // The slot is still busy, and the place in the queue and in the client quota is free again.
    assert.deepEqual([queue.getQueueStatus().activeJobs, queue.getQueueStatus().queueLength], [1, 0]);
    assert.doesNotThrow(() => queue.assertSliceQueueCapacity('A'));
    assert.equal(await release(), 'done');
    assert.equal(started, false);
});

test('a job that started in time is not touched by the wait limit', async () => {
    const slow = () => new Promise((resolve) => { setTimeout(() => resolve('finished'), 200); });
    assert.equal(await queue.enqueueSliceJob(slow, { queueKey: 'B' }), 'finished');
});

test('a task that throws at once gives its slot back', async () => {
    await assert.rejects(queue.enqueueSliceJob(() => { throw new Error('boom'); }, { queueKey: 'C' }), /boom/);
    assert.equal(await queue.enqueueSliceJob(async () => 'next', { queueKey: 'C' }), 'next');
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.equal(queue.getQueueStatus().activeJobs, 0);
});
