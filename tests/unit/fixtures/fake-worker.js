'use strict';

// Speaks the app/worker.py protocol without Python, for geometry-worker tests.
const { createInterface } = require('node:readline');

createInterface({ input: process.stdin }).on('line', (line) => {
    const { op, args } = JSON.parse(line);
    if (op === 'hang') return;
    if (op === 'crash') process.exit(3);
    if (op === 'flood') {
        process.stdout.write('x'.repeat(5_000_000));
        return;
    }
    if (op === 'garbage') {
        console.log(args.text || 'not json');
        return;
    }
    if (op === 'fail') {
        console.error('native library details');
        console.log(JSON.stringify({ ok: false, code: 'INVALID_SOURCE_GEOMETRY', error: 'bad mesh' }));
        return;
    }
    console.log(JSON.stringify({ ok: true, result: { pid: process.pid, args, env: Object.keys(process.env) } }));
});
