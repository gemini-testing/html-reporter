'use strict';

const os = require('node:os');
const path = require('node:path');
const fs = require('fs-extra');
const {ToolRunner} = require('lib/gui/tool-runner');
const {GuiReportBuilder} = require('lib/report-builder/gui');
const {SqliteClient} = require('lib/sqlite-client');
const {HtmlReporter} = require('lib/plugin-api');
const {ImagesInfoSaver} = require('lib/images-info-saver');
const {TestplaneTestAdapter} = require('lib/adapters/test/testplane');
const {SUCCESS, FAIL, UPDATED} = require('lib/constants');

describe('GUI reference updates', () => {
    const sandbox = sinon.createSandbox();
    const size = {width: 10, height: 10};
    let dir, db, builder, runner, adapter, htmlReporter;

    const refPath = name => path.join(dir, name + '.png');
    const readRef = name => fs.readFileSync(refPath(name), 'utf8');
    const latest = tree => tree.results.byId[tree.results.allIds.at(-1)];
    const reopen = async () => {
        db.close();
        db = await SqliteClient.create({htmlReporter, reportPath: dir, reuse: true});
        return GuiReportBuilder.create({htmlReporter, reporterConfig: {path: dir}, dbClient: db,
            imagesInfoSaver: sandbox.createStubInstance(ImagesInfoSaver)}).buildTreeFromCurrentDb();
    };

    beforeEach(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gui-accept-'));
        sandbox.stub(os, 'tmpdir').returns(dir);
        htmlReporter = HtmlReporter.create({baseHost: ''});
        db = await SqliteClient.create({htmlReporter, reportPath: dir});
        const imagesInfoSaver = sandbox.createStubInstance(ImagesInfoSaver);
        imagesInfoSaver.save.callsFake(result => result);
        const reporterConfig = {path: dir};
        builder = GuiReportBuilder.create({htmlReporter, reporterConfig, dbClient: db, imagesInfoSaver});
        const test = {
            id: 'checkout', title: 'checkout', fullTitle: () => 'checkout', file: __filename, browserId: 'chrome',
            clone: () => ({...test})
        };
        adapter = TestplaneTestAdapter.create(test);
        const toolAdapter = {
            reporterConfig, updateReference: sandbox.stub(),
            config: {getScreenshotPath: (_, state) => refPath(state)}
        };
        runner = ToolRunner.create({toolAdapter, paths: [], cli: {}});
        sandbox.stub(runner, '_ensureReportBuilder').returns(builder);
        sandbox.stub(runner, '_getTestAdapterById').returns(adapter);
    });

    afterEach(async () => {
        sandbox.restore();
        db.close();
        await fs.remove(dir);
    });

    const accept = async ({failed = false, acceptAll = false} = {}) => {
        const assertViewResults = ['banner', 'price'].map(stateName => {
            fs.writeFileSync(refPath(stateName), 'old-' + stateName);
            fs.writeFileSync(path.join(dir, stateName + '-actual.png'), 'new-' + stateName);
            return {
                stateName, refImg: {path: refPath(stateName), size}, currImg: {path: stateName + '-actual.png', size},
                diffImg: {path: stateName + '-diff.png', size}, meta: {mlModel: 'default@1'},
                ...(failed && stateName === 'price' && {name: 'ImageDiffError'})
            };
        });
        const original = await builder.addTestResult(adapter.createTestResult({
            status: failed ? FAIL : SUCCESS, assertViewResults, duration: 1,
            error: failed ? {name: 'AssertViewError', message: 'image comparison failed'} : undefined
        }));
        const {images} = builder.getTestBranch(original.id);
        const matches = images.filter(image => acceptAll || image.status === SUCCESS).map(image => image.id);
        const [branch] = await runner.updateReferenceImage(runner.getTestsDataToUpdateRefs(matches));
        return branch.images.map(image => image.id);
    };

    it('keeps an unaccepted failure when reopening a mixed result', async () => {
        await accept({failed: true});

        assert.equal(readRef('banner'), 'new-banner');
        assert.equal(readRef('price'), 'old-price');
        const tree = await reopen();
        const result = latest(tree);
        assert.equal(result.status, FAIL);
        assert.deepEqual(result.imageIds.map(id => tree.images.byId[id].status), [UPDATED, FAIL]);
    });

    it('restores only the first reference and keeps the remaining update after reopening', async () => {
        const [banner] = await accept();
        assert.equal(readRef('banner'), 'new-banner');
        assert.equal(readRef('price'), 'new-price');

        await runner.undoAcceptImages(runner.getTestsDataToUpdateRefs([banner]));

        assert.equal(readRef('banner'), 'old-banner');
        assert.equal(readRef('price'), 'new-price');
        const tree = await reopen();
        const result = latest(tree);
        assert.lengthOf(tree.results.allIds, 2);
        assert.equal(result.status, UPDATED);
        assert.isTrue(result.metaInfo.acceptedByML);
        assert.deepEqual(result.imageIds.map(id => tree.images.byId[id].status), [SUCCESS, UPDATED]);
    });

    it('restores a real failure on partial Undo and removes the failed update on final Undo', async () => {
        const [banner, price] = await accept({failed: true, acceptAll: true});
        await runner.undoAcceptImages(runner.getTestsDataToUpdateRefs([price]));

        assert.equal(readRef('price'), 'old-price');
        assert.equal(latest(builder.testsTree).status, FAIL);
        assert.equal(latest(builder.buildTreeFromCurrentDb()).status, FAIL);

        await runner.undoAcceptImages(runner.getTestsDataToUpdateRefs([banner]));
        const tree = await reopen();
        assert.lengthOf(tree.results.allIds, 1);
        assert.equal(latest(tree).status, FAIL);
    });

    it('removes just the update attempt after both references are undone in reverse order', async () => {
        const [banner, price] = await accept();
        await runner.undoAcceptImages(runner.getTestsDataToUpdateRefs([price]));
        await runner.undoAcceptImages(runner.getTestsDataToUpdateRefs([banner]));

        assert.equal(readRef('price'), 'old-price');
        assert.equal(readRef('banner'), 'old-banner');
        const tree = await reopen();
        assert.lengthOf(tree.results.allIds, 1);
        assert.equal(latest(tree).status, SUCCESS);
    });
});
