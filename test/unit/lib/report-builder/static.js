'use strict';

const fsOriginal = require('fs-extra');
const _ = require('lodash');
const proxyquire = require('proxyquire');
const sinon = require('sinon');
const {HtmlReporter} = require('lib/plugin-api');
const {ERROR, SKIPPED} = require('lib/constants/test-statuses');
const {LOCAL_DATABASE_NAME} = require('lib/constants/database');
const {SqliteClient} = require('lib/sqlite-client');
const {makeSqlDatabaseFromFile} = require('lib/db-utils/server');
const {AttachmentType} = require('lib/types');
const {PlaywrightTestResultAdapter} = require('lib/adapters/test-result/playwright');
const {TestplaneTestResultAdapter} = require('lib/adapters/test-result/testplane');

const TEST_REPORT_PATH = 'test';
const TEST_DB_PATH = `${TEST_REPORT_PATH}/${LOCAL_DATABASE_NAME}`;

describe('StaticReportBuilder', () => {
    const sandbox = sinon.sandbox.create();
    let StaticReportBuilder, htmlReporter, dbClient, workers, imagesInfoSaver;
    let cacheExpectedPaths = new Map(), cacheAllImages = new Map(), cacheDiffImages = new Map();

    const fs = _.clone(fsOriginal);

    const originalUtils = proxyquire('lib/server-utils', {
        'fs-extra': fs
    });
    const utils = _.clone(originalUtils);

    const {ImagesInfoSaver} = proxyquire('lib/images-info-saver', {
        'fs-extra': fs,
        './server-utils': utils
    });

    const {LocalImagesSaver} = proxyquire('lib/local-image-file-saver.ts', {
        './server-utils': utils
    });

    const mkStaticReportBuilder_ = async ({reporterConfig} = {}) => {
        reporterConfig = _.defaults(reporterConfig, {baseHost: '', path: TEST_REPORT_PATH, baseTestPath: ''});

        htmlReporter = _.extend(HtmlReporter.create({baseHost: ''}), {
            reportsSaver: {
                saveReportData: sandbox.stub()
            },
            imagesSaver: LocalImagesSaver
        });

        dbClient = await SqliteClient.create({htmlReporter, reportPath: TEST_REPORT_PATH});
        imagesInfoSaver = sinon.createStubInstance(ImagesInfoSaver);

        imagesInfoSaver.save.callsFake(_.identity);

        const reportBuilder = StaticReportBuilder.create({htmlReporter, reporterConfig, dbClient, imagesInfoSaver});
        workers = {saveDiffTo: sinon.stub()};

        reportBuilder.registerWorkers(workers);

        return reportBuilder;
    };

    const stubTest_ = (opts = {}) => {
        return _.defaultsDeep(opts, {
            state: {name: 'name-default'},
            imageDir: '',
            imagesInfo: []
        });
    };

    beforeEach(() => {
        StaticReportBuilder = proxyquire('lib/report-builder/static', {
            'fs-extra': fs,
            '../server-utils': utils,
            '../images-info-saver': {ImagesInfoSaver}
        }).StaticReportBuilder;
    });

    afterEach(() => {
        cacheAllImages.clear();
        cacheExpectedPaths.clear();
        cacheDiffImages.clear();

        fs.removeSync(TEST_DB_PATH);
        sandbox.restore();
    });

    it('should mask nested history in the returned result and database', async () => {
        const builder = await mkStaticReportBuilder_({
            reporterConfig: {secretConfigFilter: value => value === 'custom' ? 'hidden' : undefined}
        });
        const history = [{n: 'setup', a: [], c: [
            {n: 'Bearer example', a: ['plain', 'AQADexample', 'custom']},
            {n: 'enterText', a: ['query', 'example'], argSelectors: ['#search', '#password']}
        ]}];

        const result = await builder.addTestResult(stubTest_({history}));

        const expected = [{n: 'setup', a: [], c: [
            {n: 'XXXX', a: ['plain', 'XXXX', 'hidden']},
            {n: 'enterText', a: ['query', 'XXXX']}
        ]}];
        assert.deepEqual(result.history, expected);
        assert.deepEqual(JSON.parse(dbClient.query({select: 'history'}).history), expected);
        assert.equal(history[0].c[0].n, 'Bearer example');
    });

    it('should not infer inputs from another tool\'s command names', async () => {
        const builder = await mkStaticReportBuilder_();
        const history = [
            {n: '$', a: ['#password']},
            {n: 'setValue', a: ['query']},
            {n: 'Fill "label" locator(\'#password\')', a: []}
        ];

        const result = await builder.addTestResult(stubTest_({history}));

        assert.deepEqual(result.history, history);
    });

    it('should mask Testplane input using the selector from the same group', async () => {
        const builder = await mkStaticReportBuilder_();
        const steps = [{n: 'setup', a: [], g: true, c: [
            {n: '$', a: ['input[name="passwd"]']},
            {n: 'getAttribute', a: ['type']},
            {n: 'setValue', a: ['example']},
            {n: 'addValue', a: ['more']},
            {n: '$$', a: ['#search']},
            {n: 'setValue', a: ['query']}
        ]}];
        const {history} = new TestplaneTestResultAdapter({history: steps}, {});

        await builder.addTestResult(stubTest_({history}));

        const [setup] = JSON.parse(dbClient.query({select: 'history'}).history);
        assert.deepEqual(setup.c.map(step => step.a[0]), ['input[name="passwd"]', 'type', 'XXXX', 'XXXX', '#search', 'query']);
        assert.notProperty(setup.c[2], 'argSelectors');
    });

    it('should apply the same filter to Playwright input with inline or separate locators', async () => {
        const builder = await mkStaticReportBuilder_({
            reporterConfig: {secretConfigFilter: value => value === 'custom' ? 'hidden' : undefined}
        });
        const steps = [
            {title: 'Fill "example" locator(\'input[name="passwd" i]\')'},
            {title: 'Fill "example"', subtitle: 'getByLabel("Password")'},
            {title: 'Fill "Bearer example"'},
            {title: 'Fill "custom"'},
            {title: 'Fill "query"', subtitle: '#search'}
        ];
        const {history} = new PlaywrightTestResultAdapter({}, {steps});

        await builder.addTestResult(stubTest_({history}));

        const saved = JSON.parse(dbClient.query({select: 'history'}).history);
        assert.deepEqual(saved.map(step => step.n), [
            'Fill "XXXX" locator(\'input[name="passwd" i]\')', 'Fill "XXXX"', 'Fill "XXXX"', 'Fill "hidden"', 'Fill "query"'
        ]);
        assert.notInclude(JSON.stringify(saved), 'getByLabel');
    });

    describe('adding test results to database', () => {
        let reportBuilder;

        beforeEach(async () => {
            reportBuilder = await mkStaticReportBuilder_();
        });

        it('should use test results status', async () => {
            await reportBuilder.addTestResult(stubTest_({status: ERROR}));

            dbClient.close();

            const db = await makeSqlDatabaseFromFile(TEST_DB_PATH);

            const stmt = db.prepare('SELECT * from suites');
            const result = stmt.getAsObject([]);
            stmt.free();
            db.close();

            assert.equal(result.status, ERROR);
        });

        it('should use timestamp from test result when it is present', async () => {
            await reportBuilder.addTestResult(stubTest_({timestamp: 100500}));

            dbClient.close();

            const db = await makeSqlDatabaseFromFile(TEST_DB_PATH);

            const stmt = db.prepare('SELECT * from suites');
            const result = stmt.getAsObject([]);
            stmt.free();
            db.close();

            assert.equal(result.timestamp, 100500);
        });

        it('should use some current timestamp when test result misses one', async () => {
            await reportBuilder.addTestResult(stubTest_());

            dbClient.close();

            const db = await makeSqlDatabaseFromFile(TEST_DB_PATH);

            const stmt = db.prepare('SELECT * from suites');
            const result = stmt.getAsObject([]);
            stmt.free();
            db.close();

            assert.isNumber(result.timestamp);
        });

        it('should write skipped result if the latest result of the test is not skipped', async () => {
            const mkTestResult_ = (opts) => stubTest_(_.defaults(opts, {testPath: ['suite', 'test'], browserId: 'chrome', status: SKIPPED}));

            await reportBuilder.addTestResult(mkTestResult_({timestamp: 1}));
            await reportBuilder.addTestResult(mkTestResult_({timestamp: 2, status: ERROR}));
            await reportBuilder.addTestResult(mkTestResult_({timestamp: 3}));

            dbClient.close();

            const db = await makeSqlDatabaseFromFile(TEST_DB_PATH);
            const [result] = db.exec('SELECT status FROM suites ORDER BY timestamp');
            db.close();

            assert.deepEqual(result.values.map(([status]) => status), [SKIPPED, ERROR, SKIPPED]);
        });
    });

    describe('saving images', () => {
        let reportBuilder;

        beforeEach(async () => {
            reportBuilder = await mkStaticReportBuilder_();
        });

        it('should use images info saver to save images', async () => {
            const testResult = stubTest_({assertViewResults: [{refImg: {path: 'ref/path'}, stateName: 'plain'}]});

            await reportBuilder.addTestResult(testResult);

            assert.calledOnceWith(imagesInfoSaver.save, testResult, workers);
        });
    });

    describe('add badge attachment', () => {
        it('should add attachment with badge using callback from config', async () => {
            const mockBadges = [
                {
                    title: 'test badge',
                    icon: 'BranchesRight'
                },
                null,
                {
                    icon: 'BranchesRight'
                }
            ];

            const filteredBadges = mockBadges.filter(badge => badge && badge.title);

            const generateBadges = sinon.spy(() => mockBadges);

            const reportBuilder = await mkStaticReportBuilder_({
                reporterConfig: {
                    generateBadges
                }
            });

            const testResult = stubTest_({attachments: [], stateName: 'plain'});

            await reportBuilder.addTestResult(testResult);

            dbClient.close();

            const db = await makeSqlDatabaseFromFile(TEST_DB_PATH);

            const stmt = db.prepare('SELECT * from suites');
            const result = stmt.getAsObject([]);
            stmt.free();
            db.close();

            const badgesAttachment = JSON.parse(result.attachments).find(({type}) => type === AttachmentType.Badges);

            assert.exists(badgesAttachment);
            assert.equal(badgesAttachment.type, AttachmentType.Badges);
            assert.deepEqual(badgesAttachment.list, filteredBadges);
            assert.calledOnceWith(generateBadges, {
                attachments: [{list: filteredBadges, type: 1}],
                imageDir: '',
                imagesInfo: [],
                state: {name: 'name-default'},
                stateName: 'plain'
            });
        });
    });

    describe('saving error details', () => {
        beforeEach(async () => {
            sandbox.stub(utils, 'saveErrorDetails').resolves();
        });

        it('should not save error details if turned off', async () => {
            const reportBuilder = await mkStaticReportBuilder_({
                reporterConfig: {saveErrorDetails: false, path: TEST_REPORT_PATH}
            });
            const testResult = stubTest_({errorDetails: {filePath: 'some-path'}});

            await reportBuilder.addTestResult(testResult);

            assert.notCalled(utils.saveErrorDetails);
        });

        it('should use server-utils to save error details if needed', async () => {
            const reportBuilder = await mkStaticReportBuilder_({
                reporterConfig: {saveErrorDetails: true, path: TEST_REPORT_PATH}
            });
            const testResult = stubTest_({errorDetails: {filePath: 'some-path'}});

            await reportBuilder.addTestResult(testResult);

            assert.calledOnceWith(utils.saveErrorDetails, testResult, TEST_REPORT_PATH);
        });
    });

    describe('finalization', () => {
        let reportBuilder;

        beforeEach(async () => {
            reportBuilder = await mkStaticReportBuilder_();
            sandbox.stub(fs, 'writeJson');
            sandbox.stub(fs, 'remove');
        });

        it('should not resave databaseUrls file with path to sqlite db when it is not moved', async () => {
            htmlReporter.reportsSaver = null;

            await reportBuilder.finalize();

            assert.notCalled(fs.writeJson);
            assert.notCalled(fs.remove);
        });

        it('should save databaseUrls file with custom path to sqlite db', async () => {
            htmlReporter.reportsSaver.saveReportData.resolves('sqlite-copy.db');

            await reportBuilder.finalize();

            assert.calledWithExactly(fs.writeJson, sinon.match.string, {
                dbUrls: ['sqlite-copy.db'],
                jsonUrls: []
            });
            assert.calledWithExactly(fs.remove, TEST_DB_PATH);
        });

        it('should save databaseUrls file with absolute path to sqlite db', async () => {
            htmlReporter.reportsSaver.saveReportData.resolves('/tmp/sqlite.db');

            await reportBuilder.finalize();

            assert.calledWithExactly(fs.writeJson, sinon.match.string, {
                dbUrls: ['/tmp/sqlite.db'],
                jsonUrls: []
            });
            assert.calledWithExactly(fs.remove, TEST_DB_PATH);
        });

        it('should save databaseUrls file with url to sqlite db', async () => {
            htmlReporter.reportsSaver.saveReportData.resolves('https://localhost/sqlite.db');

            await reportBuilder.finalize();

            assert.calledWithExactly(fs.writeJson, sinon.match.string, {
                dbUrls: ['https://localhost/sqlite.db'],
                jsonUrls: []
            });
            assert.calledWithExactly(fs.remove, TEST_DB_PATH);
        });
    });
});
