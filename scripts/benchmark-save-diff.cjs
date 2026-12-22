'use strict';

const assert = require('node:assert/strict');
const {mkdtemp, readFile, rm} = require('node:fs/promises');
const {createRequire} = require('node:module');
const os = require('node:os');
const {join, resolve} = require('node:path');
const {performance} = require('node:perf_hooks');

const warmups = 5;
const samples = 24;

async function main() {
    const [workerPath, candidatePath, reference, current] = process.argv.slice(2);
    assert(current, 'Usage: node scripts/benchmark-save-diff.cjs WORKER_MODULE CANDIDATE REFERENCE.png CURRENT.png');
    const worker = resolve(workerPath);
    const candidateEntry = require.resolve(resolve(candidatePath));
    const proxyquire = createRequire(candidateEntry)('proxyquire').noCallThru();
    const implementations = [require(worker), proxyquire(worker, {'looks-same': require(candidateEntry)})];
    const opts = {reference: resolve(reference), current: resolve(current), diffColor: '#ff00ff',
        tolerance: 2.3, ignoreCaret: false, antialiasingTolerance: 6};
    const dir = await mkdtemp(join(os.tmpdir(), 'html-reporter-diff-bench-'));
    try {
        const files = [join(dir, 'baseline.png'), join(dir, 'candidate.png')];
        const results = await Promise.all(implementations.map((impl, i) => impl.saveDiffTo(opts, files[i])));
        assert.equal(results[0], results[1]);
        const [expected, actual] = await Promise.all(files.map(file => readFile(file)));
        assert(actual.equals(expected), 'Diff PNG bytes differ');
        const times = [[], []];
        for (let i = 0; i < samples + warmups; i++) {
            for (const index of i % 2 ? [1, 0] : [0, 1]) {
                const start = performance.now();
                await implementations[index].saveDiffTo(opts, files[index]);
                if (i >= warmups) times[index].push(performance.now() - start);
            }
        }
        const [before, after] = times.map(values => {
            values.sort((a, b) => a - b);
            return (values[samples / 2 - 1] + values[samples / 2]) / 2;
        });
        console.log(`${process.platform} ${process.arch}, ${os.cpus()[0].model}, Node ${process.version}; ${warmups} warmups, ${samples} samples`);
        console.log(`saveDiffTo p50: ${before.toFixed(3)} ms → ${after.toFixed(3)} ms (${(before / after).toFixed(2)}x); identical return value and PNG bytes`);
    } finally {
        await rm(dir, {recursive: true, force: true});
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
