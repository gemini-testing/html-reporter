'use strict';

const _ = require('lodash');
const path = require('path');
const {PassThrough} = require('node:stream');
const {json} = require('node:stream/consumers');
const proxyquire = require('proxyquire');
const {App} = require('lib/gui/app');
const {GuiTreeCache} = require('lib/gui/tree-cache');
const {stubToolAdapter} = require('../../utils');

describe('lib/gui/server', () => {
    const sandbox = sinon.createSandbox();
    let server;
    let expressStub;
    let bodyParserStub;
    let staticMiddleware;
    let initPluginRoutesStub;
    let RouterStub;
    let onExitCallback;
    let appData;
    let logError;

    const mkExpressApp_ = () => ({
        use: sandbox.stub(),
        get: sandbox.stub(),
        set: sandbox.stub(),
        post: sandbox.stub(),
        listen: sandbox.stub().callsArg(2),
        static: sandbox.stub()
    });

    const startServer = (opts = {}) => {
        opts = _.defaults(opts, {
            paths: [],
            toolAdapter: stubToolAdapter(),
            cli: {
                options: {hostname: 'localhost', port: '4444'}
            }
        });

        return server.start(opts);
    };

    const startServerAndWait = async (opts = {}) => {
        const result = await startServer(opts);
        await result.ready;

        return result;
    };

    beforeEach(() => {
        sandbox.stub(GuiTreeCache.prototype, 'read').resolves(null);
        sandbox.stub(GuiTreeCache.prototype, 'write').resolves();
        sandbox.stub(App, 'create').returns(Object.create(App.prototype));
        appData = null;
        sandbox.stub(App.prototype, 'data').get(() => appData);
        sandbox.stub(App.prototype, 'initialize').resolves();
        sandbox.stub(App.prototype, 'findEqualDiffs').resolves();
        sandbox.stub(App.prototype, 'finalize');

        expressStub = mkExpressApp_();
        staticMiddleware = sandbox.stub();
        RouterStub = sandbox.stub();
        bodyParserStub = {json: sandbox.stub()};
        initPluginRoutesStub = sandbox.stub();
        onExitCallback = undefined;
        logError = sandbox.stub();

        server = proxyquire('lib/gui/server', {
            express: Object.assign(() => expressStub, {
                static: staticMiddleware,
                Router: () => RouterStub
            }),
            'body-parser': bodyParserStub,
            'signal-exit': {onExit: sandbox.stub().callsFake(callback => {
                onExitCallback = callback;
            })},
            '../common-utils': {logger: {log: sandbox.stub(), error: logError}},
            './routes/plugins': {initPluginsRoutes: initPluginRoutesStub}
        });
    });

    afterEach(() => {
        sandbox.restore();
    });

    it('should init server from api', async () => {
        const toolAdapter = stubToolAdapter();
        const {guiApi} = toolAdapter;

        await startServerAndWait({toolAdapter});

        assert.calledOnceWith(guiApi.initServer, expressStub);
        assert.calledOnceWith(guiApi.serverListening, {url: 'http://localhost:4444'});
        assert.calledOnceWith(guiApi.serverReady, {url: 'http://localhost:4444'});
    });

    it('should init server only after body is parsed', async () => {
        const toolAdapter = stubToolAdapter();
        const {guiApi} = toolAdapter;

        await startServerAndWait({toolAdapter});

        assert.callOrder(bodyParserStub.json, guiApi.initServer, guiApi.serverListening, guiApi.serverReady);
    });

    it('should init server before any static middleware starts', async () => {
        const toolAdapter = stubToolAdapter();
        const {guiApi} = toolAdapter;

        await startServerAndWait({toolAdapter});

        assert.callOrder(guiApi.initServer, staticMiddleware, guiApi.serverListening, guiApi.serverReady);
    });

    it('should serve fresh data and signal readiness while the next snapshot is still being saved', async () => {
        let finish;
        const writing = new Promise(resolve => {
            finish = resolve;
        });
        GuiTreeCache.prototype.write.returns(writing);
        appData = {tree: 'fresh'};
        const toolAdapter = stubToolAdapter();
        toolAdapter.initGuiHandler = sandbox.stub().resolves();
        const result = await startServer({toolAdapter});
        const init = expressStub.get.withArgs('/init').firstCall.args[1];
        const res = {json: sandbox.stub()};
        const request = init({query: {}}, res);

        try {
            await new Promise(resolve => setImmediate(resolve));
            assert.calledOnceWith(GuiTreeCache.prototype.write, appData);
            assert.calledOnce(toolAdapter.guiApi.serverReady);
            assert.calledOnceWith(res.json, appData);
        } finally {
            finish();
            await Promise.all([request, result.ready]);
        }
    });

    it('should start listening before app initialization is completed', async () => {
        let completeInitialization;
        App.prototype.initialize.callsFake(() => new Promise(resolve => {
            completeInitialization = resolve;
        }));
        const toolAdapter = stubToolAdapter();
        const {guiApi} = toolAdapter;

        const result = await startServer({toolAdapter});

        assert.calledOnce(guiApi.serverListening);
        assert.notCalled(guiApi.serverReady);

        await new Promise(resolve => setImmediate(resolve));
        completeInitialization();
        await result.ready;

        assert.calledOnce(guiApi.serverReady);
    });

    [
        {url: '/', page: 'gui.html'},
        {url: '/new-ui', page: 'gui.html'},
        {url: '/old-ui', page: 'old-ui-gui.html'}
    ].forEach(({url, page}) => {
        it(`should serve ${page} at ${url}`, async () => {
            await startServer();
            const route = expressStub.get.getCalls().find(call => _.castArray(call.args[0]).includes(url));
            const response = {sendFile: sandbox.stub()};

            assert.exists(route);
            route.args[1]({}, response);

            assert.calledOnceWith(response.sendFile, path.resolve('lib/static', page));
        });
    });

    ['sql-wasm.js', 'sql-wasm.wasm'].forEach(file => {
        it(`should serve ${file} before the report directory is populated`, async () => {
            await startServer();
            const route = expressStub.get.getCalls().find(call => call.args[0] === `/${file}`);
            const response = {sendFile: sandbox.stub()};

            assert.exists(route);
            route.args[1]({}, response);

            assert.calledOnceWith(response.sendFile, require.resolve(`@gemini-testing/sql.js/dist/${file}`));
        });
    });

    it('should properly complete app working', async () => {
        sandbox.stub(process, 'kill');
        sandbox.stub(process, 'exit');

        const result = await startServer();
        await result.ready;

        onExitCallback();
        await new Promise(resolve => setImmediate(resolve));

        assert.calledOnce(App.prototype.finalize);
    });

    it('should serve the cache before discovery completes and the fresh tree afterwards', async () => {
        let finish;
        App.prototype.initialize.callsFake(() => new Promise(resolve => {
            finish = resolve;
        }));
        const snapshot = {tree: {suites: {allIds: ['cached']}}, timestamp: 1, date: 'date'};
        GuiTreeCache.prototype.read.resolves(async function* (metadata) {
            yield metadata.slice(0, -1) + ',';
            yield JSON.stringify(snapshot).slice(1);
        });
        const toolAdapter = stubToolAdapter();
        sandbox.stub(toolAdapter.htmlReporter, 'values').value({format: () => 'current'});
        toolAdapter.initGuiHandler = sandbox.stub().resolves();
        const result = await startServer({toolAdapter});
        const init = expressStub.get.withArgs('/init').firstCall.args[1];
        const res = Object.assign(new PassThrough(), {
            type: sandbox.stub().returnsThis(),
            json: sandbox.stub(),
            status: sandbox.stub().returnsThis()
        });

        const body = json(res);
        await init({query: {cached: '1'}}, res);
        assert.calledWith(res.type, 'application/json');
        assert.notCalled(res.json);
        const preview = await body;
        assert.deepInclude(preview, {
            ...snapshot,
            isCached: true,
            autoRun: false,
            apiValues: {format: toolAdapter.htmlReporter.values.format.toString()}
        });
        assert.notCalled(res.status);
        assert.notCalled(toolAdapter.initGuiHandler);

        const guard = expressStub.use.getCalls().map(call => call.args[0]).find(fn => fn?.constructor.name === 'AsyncFunction');
        const next = sandbox.stub();
        await guard({}, res, next);
        assert.calledWith(res.status, 503);
        assert.notCalled(next);

        res.json.resetHistory();
        const request = init({query: {}}, res);
        await new Promise(resolve => setImmediate(resolve));
        assert.notCalled(res.json);
        const fresh = {tree: {suites: {allIds: ['fresh']}}};
        appData = fresh;
        finish();
        await result.ready;
        await request;
        assert.calledWith(res.json, fresh);
        assert.calledWith(GuiTreeCache.prototype.write, fresh);
        await guard({}, res, next);
        assert.calledOnce(next);
    });

    it('should not send a second response when a preview client disconnects', async () => {
        let finish;
        App.prototype.initialize.callsFake(() => new Promise(resolve => {
            finish = resolve;
        }));
        GuiTreeCache.prototype.read.resolves(async function* () {
            yield '{"isCached":true,';
            yield '"tree":{}}';
        });
        const result = await startServer();
        const init = expressStub.get.withArgs('/init').firstCall.args[1];
        const res = Object.assign(new PassThrough(), {
            type: sandbox.stub(),
            json: sandbox.stub(),
            status: sandbox.stub().returnsThis()
        });
        res.once('data', () => res.destroy());
        await init({query: {cached: '1'}}, res);
        assert.isTrue(res.destroyed);
        assert.notCalled(res.status);
        assert.notCalled(res.json);
        finish();
        await result.ready;
    });

    it('should return discovery errors without overwriting the cache', async () => {
        App.prototype.initialize.rejects(new Error('read failed'));
        const result = await startServer();
        await assert.isRejected(result.ready, 'read failed');
        const init = expressStub.get.withArgs('/init').firstCall.args[1];
        const res = {json: sandbox.stub(), status: sandbox.stub().returnsThis()};
        await init({query: {}}, res);
        assert.calledWith(res.status, 500);
        assert.notCalled(GuiTreeCache.prototype.write);
    });

    it('should wait for the fresh tree when autoRun is enabled even if a cache exists', async () => {
        let finish;
        App.prototype.initialize.callsFake(() => new Promise(resolve => {
            finish = resolve;
        }));
        GuiTreeCache.prototype.read.resolves({tree: {suites: {allIds: ['cached']}}});
        const toolAdapter = stubToolAdapter();
        toolAdapter.initGuiHandler = sandbox.stub().resolves();
        const result = await startServer({toolAdapter, cli: {options: {autoRun: true, port: '4444', hostname: 'localhost'}}});
        const init = expressStub.get.withArgs('/init').firstCall.args[1];
        const res = {json: sandbox.stub(), status: sandbox.stub().returnsThis()};
        const request = init({query: {cached: '1'}}, res);
        await new Promise(resolve => setImmediate(resolve));
        assert.notCalled(res.json);
        appData = {
            tree: {suites: {allIds: ['fresh']}},
            autoRun: true
        };
        finish();
        await result.ready;
        await request;
        assert.calledOnceWith(res.json, appData);
        assert.notCalled(res.status);
    });

    it('should reject a competing run until the last repeat finishes', async () => {
        const run = sandbox.stub(App.prototype, 'run').resolves();
        let completeLastRepeat;
        run.onSecondCall().returns(new Promise(resolve => {
            completeLastRepeat = resolve;
        }));
        sandbox.stub(App.prototype, 'sendClientEvent');
        await startServerAndWait();
        const post = expressStub.post.withArgs('/run').firstCall.args[1];
        const res = {
            sendStatus: sandbox.stub(),
            status: sandbox.stub().returnsThis(),
            send: sandbox.stub()
        };
        const request = {body: {tests: [], repeatCount: 2}};

        const first = post(request, res);
        assert.calledOnceWith(res.sendStatus, 200);
        await new Promise(resolve => setImmediate(resolve));
        await post(request, res);

        assert.calledWith(res.status, 409);
        assert.calledTwice(run);

        completeLastRepeat();
        await first;
        await post(request, res);

        assert.equal(run.callCount, 4);
        assert.calledTwice(res.sendStatus);
    });

    it('should end a failed run and accept the next request', async () => {
        const run = sandbox.stub(App.prototype, 'run').resolves();
        run.onFirstCall().rejects(new Error('runner failed'));
        const sendEvent = sandbox.stub(App.prototype, 'sendClientEvent');
        await startServerAndWait();
        const post = expressStub.post.withArgs('/run').firstCall.args[1];
        const res = {sendStatus: sandbox.stub(), headersSent: true};
        const request = {body: {tests: [], repeatCount: 2}};

        await post(request, res);
        assert.calledOnce(logError);
        assert.calledWith(sendEvent, 'repeatsLeft', {repeatLeft: 0});
        assert.calledWith(sendEvent, 'end');

        await post(request, res);
        assert.calledThrice(run);
        assert.calledTwice(res.sendStatus);
    });

    it('should correctly set json replacer', async () => {
        const toolAdapter = stubToolAdapter();

        await startServer({toolAdapter});

        assert.calledOnceWith(expressStub.set, 'json replacer', sinon.match.func);
    });

    it('should try to attach plugins middleware on startup', async () => {
        const reporterConfig = {
            path: 'test-path',
            plugins: [
                {name: 'test-plugin', component: 'TestComponent'}
            ]
        };
        const toolAdapter = stubToolAdapter({reporterConfig});

        await startServer({toolAdapter});

        assert.calledOnceWith(initPluginRoutesStub, RouterStub, reporterConfig);
    });
});
