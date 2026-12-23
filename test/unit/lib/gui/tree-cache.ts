import {ok} from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {text} from 'node:stream/consumers';
import fs from 'fs-extra';
import sinon from 'sinon';
import {gzipSync} from 'node:zlib';
import {GuiTreeCache} from 'lib/gui/tree-cache';
import {GuiTestsTreeBuilder} from 'lib/tests-tree-builder/gui';
import type {ReporterTestResult} from 'lib/adapters/test-result';
import {logger} from 'lib/common-utils';
import {stubToolAdapter} from 'test/unit/utils';
import type {ServerArgs} from 'lib/gui';
import type {ToolRunnerTree} from 'lib/gui/tool-runner';

describe('GUI tree cache', () => {
    let directory: string;
    let args: ServerArgs;
    const snapshot = {
        tree: GuiTestsTreeBuilder.create().tree,
        timestamp: 123,
        date: 'date'
    };

    beforeEach(async () => {
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'gui-tree-cache-'));
        const toolAdapter = stubToolAdapter();
        toolAdapter.reporterConfig.path = directory;
        args = {
            paths: [],
            cli: {tool: {browser: ['chrome']}, options: {}},
            toolAdapter
        } as unknown as ServerArgs;
    });

    afterEach(async () => {
        await fs.remove(directory);
    });

    it('should save a snapshot without config or executable functions', async () => {
        const cache = new GuiTreeCache(args);
        await cache.write({...snapshot, config: {customGui: {initialize: () => undefined}}} as unknown as ToolRunnerTree);

        const preview = await cache.read();
        ok(preview);
        const [first, second] = await Promise.all([
            text(preview('{"isCached":true}')),
            text(preview('{"autoRun":false}'))
        ]);
        assert.deepEqual(JSON.parse(first), {
            ...snapshot,
            isCached: true
        });
        assert.deepEqual(JSON.parse(second), {
            ...snapshot,
            autoRun: false
        });
        assert.deepEqual(await fs.readdir(directory), ['.gui-tree-cache']);
    });

    it('should deliver a large snapshot in chunks and allow a second reader after cancellation', async () => {
        const cache = new GuiTreeCache(args);
        const date = 'кириллица 🎯'.repeat(200000);
        await cache.write({...snapshot, date} as unknown as ToolRunnerTree);
        const preview = await cache.read();
        ok(preview);

        for await (const chunk of preview('{"isCached":true}')) {
            if (Buffer.isBuffer(chunk)) {
                assert.isBelow(chunk.length, Buffer.byteLength(date));
                break;
            }
        }

        assert.equal(JSON.parse(await text(preview('{"isCached":true}'))).date, date);
    });

    it('should not reuse a snapshot for a different set of files or browsers', async () => {
        await new GuiTreeCache(args).write(snapshot as unknown as ToolRunnerTree);
        assert.isNull(await new GuiTreeCache({...args, paths: ['other.ts']}).read());
        args.cli.tool.browser = ['firefox'];
        assert.isNull(await new GuiTreeCache(args).read());
    });

    for (const variable of ['TESTPLANE_SETS', 'HERMIONE_SETS']) {
        it(`should distinguish sets selected through ${variable}`, async () => {
            const sandbox = sinon.createSandbox();
            try {
                sandbox.stub(process, 'env').value({
                    ...process.env,
                    TESTPLANE_SETS: '',
                    [variable]: 'desktop'
                });
                await new GuiTreeCache(args).write(snapshot as unknown as ToolRunnerTree);
                assert.isNotNull(await new GuiTreeCache(args).read());

                process.env[variable] = 'touch';
                assert.isNull(await new GuiTreeCache(args).read());
            } finally {
                sandbox.restore();
            }
        });
    }

    it('should distinguish grep expressions with different flags', async () => {
        args.cli.tool.grep = /test/i;
        await new GuiTreeCache(args).write(snapshot as unknown as ToolRunnerTree);
        args.cli.tool.grep = /test/;
        assert.isNull(await new GuiTreeCache(args).read());
    });

    it('should distinguish compiled Testplane tag filters', async () => {
        args.cli.tool.tag = (tags: Set<string>): boolean => tags.has('smoke');
        await new GuiTreeCache(args).write(snapshot as unknown as ToolRunnerTree);
        assert.isNotNull(await new GuiTreeCache(args).read());

        args.cli.tool.tag = (tags: Set<string>): boolean => tags.has('regression');
        assert.isNull(await new GuiTreeCache(args).read());
    });

    it('should return a cache miss when the snapshot is missing or corrupt', async () => {
        const cache = new GuiTreeCache(args);
        assert.isNull(await cache.read());
        const file = path.join(directory, '.gui-tree-cache');
        await fs.writeFile(file, 'broken');
        assert.isNull(await cache.read());
        await fs.writeFile(file, gzipSync('{}'));
        assert.isNull(await cache.read());
        await cache.write(snapshot as unknown as ToolRunnerTree);
        const bytes = await fs.readFile(file);
        bytes[bytes.length - 1] += 1;
        await fs.writeFile(file, bytes);
        assert.isNull(await cache.read());
    });

    it('should replace the entire snapshot even when the new tree is empty', async () => {
        const cache = new GuiTreeCache(args);
        const suites = {
            allIds: ['deleted test'],
            allRootIds: ['deleted test'],
            byId: {
                'deleted test': {
                    id: 'deleted test',
                    parentId: null
                }
            }
        };
        await cache.write({...snapshot, tree: {...snapshot.tree, suites}} as unknown as ToolRunnerTree);
        const previous = await cache.read();
        await cache.write(snapshot as unknown as ToolRunnerTree);
        const current = await cache.read();
        ok(previous && current);
        assert.deepEqual(JSON.parse(await text(previous('{"isCached":true}'))).tree.suites, suites);
        assert.deepEqual(JSON.parse(await text(current('{"isCached":true}'))).tree, snapshot.tree);
    });

    it('should not let a slow initial write overwrite a later refresh', async () => {
        const cache = new GuiTreeCache(args);
        const initial = cache.write({
            ...snapshot,
            date: 'large'.repeat(1000000)
        } as ToolRunnerTree);
        const refreshed = {
            ...snapshot,
            timestamp: 456
        } as ToolRunnerTree;
        const refresh = cache.write(refreshed);
        refreshed.timestamp = 789;

        await Promise.all([initial, refresh]);
        const preview = await cache.read();
        ok(preview);
        assert.equal(JSON.parse(await text(preview('{"isCached":true}'))).timestamp, 456);
    });

    const breakReference: Record<string, (tree: ToolRunnerTree['tree']) => void> = {
        root: ({suites}) => suites.allRootIds.push('missing'),
        suite: ({suites}) => suites.byId.suite.suiteIds?.push('missing'),
        browser: ({suites}) => suites.byId['suite test'].browserIds?.push('missing'),
        result: ({browsers}) => browsers.byId['suite test chrome'].resultIds.push('missing'),
        image: ({results}) => results.byId['suite test chrome 0'].imageIds.push('missing'),
        parent: ({images}) => {
            images.byId[images.allIds[0]].parentId = 'missing';
        }
    };

    for (const [reference, corrupt] of Object.entries(breakReference)) {
        it(`should ignore a cached tree with a dangling ${reference} reference`, async () => {
            const cache = new GuiTreeCache(args);
            const builder = GuiTestsTreeBuilder.create();
            builder.addTestResult({
                testPath: ['suite', 'test'],
                browserId: 'chrome',
                attempt: 0,
                meta: {},
                imagesInfo: [{stateName: 'screen'}]
            } as ReporterTestResult);
            const {tree} = builder;
            const data = {...snapshot, tree} as ToolRunnerTree;
            await cache.write(data);
            assert.isNotNull(await cache.read());

            corrupt(tree);
            await cache.write(data);
            assert.isNull(await cache.read());
        });
    }

    it('should preserve the previous snapshot without throwing when writing fails', async () => {
        const cache = new GuiTreeCache(args);
        await cache.write(snapshot as unknown as ToolRunnerTree);
        const sandbox = sinon.createSandbox();
        try {
            sandbox.stub(fs, 'outputFile').rejects(new Error('disk full'));
            const warn = sandbox.stub(logger, 'warn');
            await cache.write({...snapshot, timestamp: 456} as unknown as ToolRunnerTree);
            assert.calledOnce(warn);
            const preview = await cache.read();
            ok(preview);
            assert.deepEqual(JSON.parse(await text(preview('{"isCached":true}'))).timestamp, 123);
            assert.deepEqual(await fs.readdir(directory), ['.gui-tree-cache']);
        } finally {
            sandbox.restore();
        }
    });
});
