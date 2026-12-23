import axiosOriginal from 'axios';
import _ from 'lodash';
import proxyquire from 'proxyquire';
import sinon, {SinonStub, SinonStubbedInstance} from 'sinon';

import {LOCAL_DATABASE_NAME, ToolName} from '@/constants';
import {ClientEvents} from '@/gui/constants';
import actionNames from '@/static/modules/action-names';
import {StaticTestsTreeBuilder} from '@/tests-tree-builder/static';
import type * as actionsModule from '@/static/modules/actions/lifecycle';
import * as runTestsActions from '@/static/modules/actions/run-tests';
import guiReducer from '@/static/modules/reducers/gui';
import defaultState from '@/static/modules/default-state';
import type {State} from '@/static/new-ui/types/store';
import {mkBrowserEntity, mkSuiteEntityLeaf} from '../../utils';
import type {TestsTreeUpdate, ToolRunnerTree} from '@/gui/tool-runner';
import {BaseTestsTreeBuilder} from '@/tests-tree-builder/base';
import {createTreePatch, snapshotTree} from '@/tests-tree-builder/tree-patch';

const axios = axiosOriginal as unknown as SinonStubbedInstance<typeof axiosOriginal>;

describe('lib/static/modules/actions/lifecycle', () => {
    const sandbox = sinon.createSandbox();
    let actions: typeof actionsModule;
    let dispatch: SinonStub;
    let getMainDatabaseUrl: SinonStub;
    let connectToDatabaseStub: SinonStub;
    let createNotificationError: SinonStub;
    let pluginsStub: {loadAll: SinonStub};
    let search: SinonStub;

    beforeEach(() => {
        dispatch = sandbox.stub();
        createNotificationError = sandbox.stub();
        getMainDatabaseUrl = sandbox.stub().returns({href: 'http://localhost/default/sqlite.db'});
        connectToDatabaseStub = sandbox.stub().resolves({});
        pluginsStub = {loadAll: sandbox.stub()};
        search = sandbox.stub().resolves();

        actions = proxyquire('lib/static/modules/actions/lifecycle', {
            '@/static/modules/search': {search},
            '@/static/modules/actions/notifications': {
                createNotificationError
            },
            '@/db-utils/client': {getMainDatabaseUrl, connectToDatabase: connectToDatabaseStub},
            '@/static/modules/plugins': pluginsStub
        });
    });

    afterEach(() => sandbox.restore());

    describe('thunkInitGuiReport', () => {
        beforeEach(() => {
            sandbox.stub(axios, 'get').resolves({data: {}});
        });

        it('should run init action on server', async () => {
            await actions.thunkInitGuiReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledOnceWith(axios.get, '/init?cached=1');
        });

        it('should fetch database from default html page', async () => {
            const href = 'http://127.0.0.1:8080/sqlite.db';
            getMainDatabaseUrl.returns({href});
            axios.get.resolves({data: {some: 'data', features: []}});

            await actions.thunkInitGuiReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledOnceWith(connectToDatabaseStub, `http://127.0.0.1:8080/${LOCAL_DATABASE_NAME}`);
        });

        it('should dispatch "INIT_GUI_REPORT" action with data from "/init" route and connection to db', async () => {
            const db = {};
            connectToDatabaseStub.resolves(db);
            axios.get.resolves({data: {some: 'data', features: []}});

            await actions.thunkInitGuiReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledOnceWith(dispatch, {
                type: actionNames.INIT_GUI_REPORT,
                payload: {some: 'data', isNewUi: undefined, db, features: []}
            });
        });

        it('should show notification if error in initialization on the server is happened', async () => {
            const customGuiError = new Error('failed to initialize custom gui');
            axios.get.rejects(customGuiError);

            await actions.thunkInitGuiReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledOnceWith(createNotificationError, 'initGuiReport', customGuiError);
            assert.calledWith(dispatch, {
                type: actionNames.UPDATE_LOADING_TITLE,
                payload: 'Failed to initialize Testplane UI'
            });
            assert.calledWith(dispatch, {
                type: actionNames.UPDATE_LOADING_IS_IN_PROGRESS,
                payload: false
            });
            assert.calledWith(dispatch, {
                type: actionNames.UPDATE_LOADING_VISIBILITY,
                payload: true
            });
        });

        it('should init plugins with the config from /init route', async () => {
            const config = {pluginsEnabled: true, plugins: []};
            axios.get.withArgs('/init?cached=1').resolves({data: {config, features: []}});

            await actions.thunkInitGuiReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledOnceWith(pluginsStub.loadAll, config);
        });

        it('should show the cache without waiting for the database or plugins, then replace it with the fresh tree', async () => {
            let finish: (value: unknown) => void = () => assert.fail('The fresh tree has not been requested yet');
            const cached = {tree: {cached: true}, features: [], isCached: true};
            const fresh = {tree: {fresh: true}, features: []};
            axios.get.withArgs('/init?cached=1').resolves({data: cached});
            axios.get.withArgs('/init').returns(new Promise(resolve => {
                finish = resolve;
            }) as never);

            const getState = sinon.stub().returns(defaultState);
            const initialization = actions.thunkInitGuiReport({isNewUi: true})(dispatch, getState, sinon.stub());
            await new Promise(resolve => setTimeout(resolve, 0));
            assert.calledWith(dispatch, {
                type: actionNames.INIT_GUI_REPORT,
                payload: {...cached, db: null, isNewUi: true}
            });
            assert.notCalled(connectToDatabaseStub);
            assert.notCalled(pluginsStub.loadAll);

            getState.returns({app: {
                nameFilter: 'entered during discovery',
                useMatchCaseFilter: true,
                useRegexFilter: false
            }});
            finish({data: fresh});
            await initialization;
            assert.calledWith(dispatch, {
                type: actionNames.INIT_GUI_REPORT,
                payload: {...fresh, db: {}, isNewUi: true, preserveUiState: true}
            });
            assert.calledOnceWith(search, 'entered during discovery', true, false, false, dispatch);
            const replacement = dispatch.getCalls().find(call => call.args[0]?.payload?.preserveUiState);
            assert.isTrue(replacement?.calledBefore(search.firstCall));
        });

        it('should apply run events from another tab only after replacing the cached tree', async () => {
            const eventSource = new window.EventTarget() as EventSource;
            const notify = (type: string, parentId: string): void => {
                eventSource.dispatchEvent(new window.MessageEvent(type, {
                    data: JSON.stringify({result: {parentId}})
                }));
            };
            const tree = BaseTestsTreeBuilder.create().tree;
            tree.browsers.byId.fresh = {
                ...mkBrowserEntity('fresh'),
                version: '1'
            };
            axios.get.withArgs('/init?cached=1').resolves({data: {isCached: true}});
            axios.get.withArgs('/init').resolves({data: {
                tree,
                features: []
            }});
            pluginsStub.loadAll.callsFake(async () => {
                notify(ClientEvents.BEGIN_STATE, 'fresh');
                notify(ClientEvents.TEST_RESULT, 'removed');
                notify(ClientEvents.TEST_RESULT, 'fresh');
            });

            await actions.thunkInitGuiReport({eventSource})(dispatch, sinon.stub().returns({tree}), sinon.stub());
            const types = (): string[] => dispatch.getCalls().map(call => call.args[0]?.type).filter(type =>
                [actionNames.INIT_GUI_REPORT, actionNames.TEST_BEGIN, actionNames.TEST_RESULT].includes(type)
            );
            assert.deepEqual(types(), [
                actionNames.INIT_GUI_REPORT,
                actionNames.INIT_GUI_REPORT,
                actionNames.TEST_BEGIN,
                actionNames.TEST_RESULT
            ]);
            notify(ClientEvents.BEGIN_STATE, 'fresh');
            assert.equal(types().at(-1), actionNames.TEST_BEGIN);
        });

        it('should keep the cached tree visible when refreshing fails', async () => {
            axios.get.withArgs('/init?cached=1').resolves({data: {features: [], isCached: true}});
            axios.get.withArgs('/init').rejects(new Error('discovery failed'));
            await actions.thunkInitGuiReport()(dispatch, sinon.stub(), sinon.stub());
            assert.neverCalledWithMatch(dispatch, {type: actionNames.UPDATE_LOADING_VISIBILITY, payload: true});
            assert.calledOnce(createNotificationError);
        });

        it('should load the fresh report even if the cached preview cannot be rendered', async () => {
            sandbox.stub(console, 'warn');
            axios.get.withArgs('/init?cached=1').resolves({data: {isCached: true}});
            axios.get.withArgs('/init').resolves({data: {features: [], autoRun: true}});
            dispatch.withArgs(sinon.match({payload: {isCached: true}})).throws(new Error('Invalid cached tree'));

            await actions.thunkInitGuiReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledWith(dispatch, {
                type: actionNames.INIT_GUI_REPORT,
                payload: {features: [], autoRun: true, isNewUi: undefined, db: {}}
            });
        });

        it('should fold watch updates during fresh init, database and plugin loading into the first ready tree', async () => {
            const watchUpdates: TestsTreeUpdate[] = [];
            const freshTree = BaseTestsTreeBuilder.create().tree;
            const emptyTreeSnapshot = snapshotTree(freshTree);
            const obsolete = {...mkSuiteEntityLeaf('obsolete'), root: true};
            freshTree.suites.byId.obsolete = obsolete;
            freshTree.suites.allIds.push('obsolete');
            const replacement = BaseTestsTreeBuilder.create().tree;
            const suite = {...mkSuiteEntityLeaf('first'), root: true};
            replacement.suites.byId.first = suite;
            replacement.suites.allIds.push('first');
            replacement.suites.allRootIds.push('first');
            replacement.suites.byHash[suite.hash] = suite;
            const second = {...mkSuiteEntityLeaf('second'), root: true};
            const latest = structuredClone(replacement);
            latest.suites.byId.second = second;
            latest.suites.allIds.push('second');
            latest.suites.allRootIds.push('second');
            const addition = structuredClone(createTreePatch(emptyTreeSnapshot, latest));
            const beforeRename = snapshotTree(latest);
            latest.suites.byId.first.name = 'updated while plugins loaded';
            const rename = createTreePatch(beforeRename, latest);

            axios.get.withArgs('/init?cached=1').resolves({data: {isCached: true}});
            axios.get.withArgs('/init').callsFake(async () => {
                watchUpdates.push({replacement: {tree: replacement} as ToolRunnerTree});
                return {data: {tree: freshTree, features: []}};
            });
            connectToDatabaseStub.callsFake(async () => {
                watchUpdates.push(addition);
                return {};
            });
            pluginsStub.loadAll.callsFake(async () => watchUpdates.push(rename));

            const watchBuffer = {pending: watchUpdates};
            await actions.thunkInitGuiReport({watchBuffer})(dispatch, sinon.stub(), sinon.stub());

            const ready = dispatch.getCalls().find(call => call.args[0]?.payload?.preserveUiState);
            const tree = ready?.args[0].payload.tree;
            assert.deepEqual(tree.suites.allIds, ['first', 'second']);
            assert.deepEqual(tree.suites.allRootIds, ['first', 'second']);
            assert.equal(tree.suites.byId.first.name, 'updated while plugins loaded');
            assert.equal(tree.suites.byHash[suite.hash].name, 'updated while plugins loaded');
            assert.isNull(watchBuffer.pending);
            assert.calledTwice(axios.get);
        });

        it('should show the discovery error returned by /init', async () => {
            const message = 'Could not read the test files';
            axios.get.rejects(Object.assign(new Error('Request failed'), {
                isAxiosError: true,
                response: {status: 500, data: {error: {message}}}
            }));

            await actions.thunkInitGuiReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledWithMatch(createNotificationError, 'initGuiReport', {message});
        });

        describe('running from the cached tree', () => {
            let state: State;

            beforeEach(() => {
                state = {...defaultState, app: {...defaultState.app}} as State;
                sandbox.stub(axios, 'post').resolves({data: {}});
                dispatch.callsFake(action => {
                    if (typeof action === 'function') {
                        return action(dispatch, () => state, null);
                    }
                    if (action) {
                        state = guiReducer(state, action);
                    }
                    return action;
                });
                axios.get.withArgs('/init?cached=1').resolves({data: {features: [], isCached: true}});
            });

            it('should wait for the database, plugins and fresh state before submitting the queued run', async () => {
                state = {...state, tree: {
                    ...state.tree,
                    suites: {...state.tree.suites, byId: {selected: mkSuiteEntityLeaf('selected', {browserIds: ['b']})}},
                    browsers: {...state.tree.browsers, byId: {b: mkBrowserEntity('chrome', {id: 'b', parentId: 'selected'})}}
                }};
                axios.get.withArgs('/init').resolves({data: {features: []}});
                let finishPlugins: () => void = () => assert.fail('Plugins have not started loading');
                pluginsStub.loadAll.returns(new Promise<void>(resolve => {
                    finishPlugins = resolve;
                }));
                const initialization = dispatch(actions.thunkInitGuiReport());
                await new Promise(resolve => setTimeout(resolve, 0));
                const tests = [{testName: 'selected', browserName: 'chrome'}];
                await dispatch(runTestsActions.thunkRunTests({tests}));
                assert.notCalled(axios.post);
                assert.calledOnce(connectToDatabaseStub);

                finishPlugins();
                await initialization;

                assert.calledOnceWith(axios.post, '/run', {tests, repeatCount: 1});
                assert.isFalse(state.app.isGuiInitializing);
                assert.isNull(state.app.queuedTestRun);
                const freshInit = dispatch.getCalls().find(call => call.args[0]?.payload?.preserveUiState);
                assert.isDefined(freshInit);
                assert.isTrue(freshInit?.calledBefore(axios.post.firstCall));
            });

            it('should cancel the queued run when discovery fails', async () => {
                let failDiscovery: (error: Error) => void = () => assert.fail('Discovery has not started');
                axios.get.withArgs('/init').returns(new Promise((_resolve, reject) => {
                    failDiscovery = reject;
                }) as never);
                const initialization = dispatch(actions.thunkInitGuiReport());
                await new Promise(resolve => setTimeout(resolve, 0));
                await dispatch(runTestsActions.thunkRunTests());

                failDiscovery(new Error('discovery failed'));
                await initialization;

                assert.notCalled(axios.post);
                assert.isNull(state.app.queuedTestRun);
                assert.isFalse(state.running);
                assert.calledWith(dispatch, {type: actionNames.PROCESS_BEGIN});
                assert.calledWith(dispatch, {type: actionNames.SET_AVAILABLE_FEATURES, payload: {features: []}});
            });
        });
    });

    it('should refresh manually from /refresh-tests using the open database', async () => {
        const db = {};
        const data = {features: []};
        const get = sandbox.stub(axios, 'get').resolves({data});

        await actions.thunkRefreshGuiReport()(dispatch, sinon.stub().returns({db}), sinon.stub());

        assert.calledOnceWith(get, '/refresh-tests');
        assert.calledWith(dispatch, {
            type: actionNames.INIT_GUI_REPORT,
            payload: {...data, db}
        });
        assert.notCalled(connectToDatabaseStub);
    });

    describe('thunkInitStaticReport', () => {
        let fetchDataFromDatabasesStub: SinonStub;
        let mergeDatabasesStub: SinonStub;
        let originalWindow: Window;
        let getSuitesTableRows: SinonStub;
        let staticTestsTreeBuilder: SinonStubbedInstance<StaticTestsTreeBuilder>;

        beforeEach(() => {
            fetchDataFromDatabasesStub = sandbox.stub().resolves();
            mergeDatabasesStub = sandbox.stub().resolves();
            getSuitesTableRows = sandbox.stub();
            staticTestsTreeBuilder = sinon.createStubInstance(StaticTestsTreeBuilder);

            staticTestsTreeBuilder.build.returns({});

            originalWindow = global.window;
            _.set(global, 'window', {
                data: {
                    apiValues: {toolName: ToolName.Testplane}
                },
                location: {
                    href: 'http://localhost/random/path.html'
                }
            });

            actions = proxyquire('lib/static/modules/actions/lifecycle', {
                '@/db-utils/client': {
                    fetchDataFromDatabases: fetchDataFromDatabasesStub,
                    mergeDatabases: mergeDatabasesStub,
                    getSuitesTableRows
                },
                '@/tests-tree-builder/static': {
                    StaticTestsTreeBuilder: {
                        create: () => staticTestsTreeBuilder
                    }
                },
                '@/static/modules/plugins': pluginsStub
            });
        });

        afterEach(() => {
            _.set(global, 'window', originalWindow);
        });

        it('should fetch databaseUrls.json for default html page', async () => {
            global.window.location.href = 'http://127.0.0.1:8080/';

            await actions.thunkInitStaticReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledOnceWith(fetchDataFromDatabasesStub, ['http://127.0.0.1:8080/databaseUrls.json']);
        });

        it('should fetch databaseUrls.json for custom html page', async () => {
            global.window.location.href = 'http://127.0.0.1:8080/some/path.html';

            await actions.thunkInitStaticReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledOnceWith(fetchDataFromDatabasesStub, ['http://127.0.0.1:8080/some/databaseUrls.json']);
        });

        it('should dispatch empty payload if fetchDatabases rejected', async () => {
            fetchDataFromDatabasesStub.rejects('stub');

            await actions.thunkInitStaticReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledWith(
                dispatch.lastCall,
                {
                    type: actionNames.INIT_STATIC_REPORT,
                    payload: sinon.match({db: null, fetchDbDetails: []})
                }
            );
        });

        it('should dispatch payload.fetchDbDetails even if "mergeDatabases" rejected', async () => {
            fetchDataFromDatabasesStub.resolves([{url: 'stub url', status: 200, data: 'stub'}]);
            mergeDatabasesStub.rejects('stub');

            await actions.thunkInitStaticReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledWith(
                dispatch.lastCall,
                {
                    type: actionNames.INIT_STATIC_REPORT,
                    payload: sinon.match({fetchDbDetails: [{url: 'stub url', status: 200, success: true}]})
                }
            );
        });

        it('should filter null data before merge databases', async () => {
            fetchDataFromDatabasesStub.resolves([{url: 'stub url1', status: 404, data: null}, {url: 'stub url2', status: 200, data: 'stub'}]);

            await actions.thunkInitStaticReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledOnceWith(mergeDatabasesStub, ['stub']);
        });

        it('should build tests tree', async () => {
            const db = {};
            const suitesFromDb = ['rows-with-suites'];
            fetchDataFromDatabasesStub.resolves([{url: 'stub url2', status: 200, data: 'stub'}]);
            // TODO: properly test this case. This PR only fixed default state, which is now correct, but
            //       this test never worked correctly
            const treeBuilderResult = {tree: undefined, stats: {}, browsers: []};

            mergeDatabasesStub.resolves(db);
            getSuitesTableRows.withArgs(db).returns(suitesFromDb);
            staticTestsTreeBuilder.build.withArgs(suitesFromDb).returns(treeBuilderResult);

            await actions.thunkInitStaticReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledWith(
                dispatch.lastCall,
                {
                    type: actionNames.INIT_STATIC_REPORT,
                    payload: sinon.match({...treeBuilderResult})
                }
            );
        });

        it('should init plugins with the config from data.js', async () => {
            const config = {pluginsEnabled: true, plugins: []};
            _.set(global.window, 'data.config', config);

            await actions.thunkInitStaticReport()(dispatch, sinon.stub(), sinon.stub());

            assert.calledOnceWith(pluginsStub.loadAll, config);
        });
    });
});
