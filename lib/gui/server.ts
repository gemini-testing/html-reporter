import path from 'path';
import {pipeline} from 'node:stream/promises';
import express from 'express';
import {onExit} from 'signal-exit';
import bodyParser from 'body-parser';
import {CONFLICT, INTERNAL_SERVER_ERROR, OK} from 'http-codes';
import type {Config} from 'testplane';
import {listenWithFallback} from './listen-with-fallback';

import {App} from './app';
import {ClientEvents, MAX_REQUEST_SIZE} from './constants';
import {logger} from '../common-utils';
import {initPluginsRoutes} from './routes/plugins';
import {BrowserFeature, Feature, ToolName} from '../constants';
import {getTimeTravelModeEnumSafe, getConfigForStaticFile} from '../server-utils';
import {GuiTreeCache} from './tree-cache';
import {NEW_ISSUE_LINK} from '../constants';
import type {ServerArgs} from './index';
import type {ServerStartData} from './api';
import type {TestplaneToolAdapter} from '../adapters/tool/testplane';
import type {ToolRunnerTree} from './tool-runner';
import type {TestplaneConfigAdapter} from '../adapters/config/testplane';
import type {UpdateTimeTravelSettingsRequest, UpdateTimeTravelSettingsResponse} from '../types';
import chalk from 'chalk';
import {TestsWatcher} from './tests-watcher';

interface CustomGuiError {
    response: {
        status: number;
        data: string;
    }
}

type TimeTravelConfig = Config['timeTravel'];

const originalBrowserConfigs = new Map<string, {timeTravel?: TimeTravelConfig, saveHistoryMode?: Config['saveHistoryMode']}>();

export type GetInitResponse = (ToolRunnerTree & {customGuiError?: CustomGuiError; isCached?: boolean} & { browserFeatures: Record<string, BrowserFeature[]>, features: Feature[]}) | null;

export const start = async (args: ServerArgs): Promise<ServerStartData> => {
    const {toolAdapter} = args;
    const {reporterConfig, guiApi} = toolAdapter;

    if (!guiApi) {
        throw new Error('Gui API must be initialized before starting gui server');
    }

    const server = express();
    let stopAll = false;
    let running = false;
    const treeCache = new GuiTreeCache(args);
    const app = App.create(args);
    const state: {
        initialization?: Promise<void>;
        cachedTree?: ReturnType<GuiTreeCache['read']>;
        initialized?: boolean;
    } = {};

    server.use(bodyParser.json({limit: MAX_REQUEST_SIZE}));

    await guiApi.initServer(server);

    // allow plugins to precede default server routes
    server.use(initPluginsRoutes(express.Router(), reporterConfig));

    // Both GUI entrypoints load SQL.js before discovery creates the static report.
    for (const file of ['sql-wasm.js', 'sql-wasm.wasm']) {
        server.get(`/${file}`, (_req, res) => res.sendFile(require.resolve(`@gemini-testing/sql.js/dist/${file}`)));
    }

    server.use(express.static(path.join(__dirname, '../static'), {index: 'gui.html'}));
    server.use(express.static(path.join(process.cwd(), reporterConfig.path)));

    server.get(['/', '/new-ui'], (_req, res) => res.sendFile(path.join(__dirname, '../static', 'gui.html')));
    server.get('/old-ui', (_req, res) => res.sendFile(path.join(__dirname, '../static', 'old-ui-gui.html')));

    server.get('/ui-mode', (_req, res) => {
        try {
            const uiMode = reporterConfig.uiMode || null;
            res.json({uiMode});
        } catch (e) {
            res.json({uiMode: null});
            console.error(`Error while getting UI config. You may report this at: ${NEW_ISSUE_LINK}`);
            console.error(e);
        }
    });

    server.get('/events', (_req, res) => {
        res.writeHead(OK, {'Content-Type': 'text/event-stream'});
        app.addClient(res);
    });

    const jsonReplacer = (_key: string, val: unknown): unknown => {
        return typeof val === 'function' ? val.toString() : val;
    };
    server.set('json replacer', jsonReplacer);

    server.get('/init', async (req, res) => {
        try {
            if (!state.initialization) {
                throw new Error('GUI initialization has not started');
            }

            if (req.query.cached === '1' && !args.cli.options.autoRun) {
                const cachedTree = await state.cachedTree;
                if (cachedTree && !state.initialized) {
                    const metadata = {
                        config: {
                            ...getConfigForStaticFile(reporterConfig),
                            customGui: {}
                        },
                        apiValues: toolAdapter.htmlReporter.values,
                        autoRun: false,
                        features: [],
                        browserFeatures: {},
                        isCached: true
                    } satisfies Omit<NonNullable<GetInitResponse>, 'tree' | 'timestamp' | 'date'>;
                    res.type('application/json');
                    await pipeline(cachedTree(JSON.stringify(metadata, jsonReplacer)), res);
                    return;
                }
            }

            await state.initialization;

            if (toolAdapter.toolName === ToolName.Testplane) {
                await (toolAdapter as TestplaneToolAdapter).initGuiHandler();
            }

            res.json(app.data satisfies GetInitResponse);
        } catch (e: unknown) {
            if (res.destroyed || res.headersSent) {
                return;
            }

            const error = e as Error;
            if (!app?.data) {
                res.status(INTERNAL_SERVER_ERROR).json({
                    error: {
                        message: `Failed to initialize GUI: ${error.message}`
                    }
                });
                return;
            }
            res.json({
                ...app.data,
                customGuiError: {
                    response: {
                        status: INTERNAL_SERVER_ERROR,
                        data: `Error while trying to initialize custom GUI: ${error.message}`
                    }
                }
            } satisfies GetInitResponse);
        }
    });

    server.use(async (_req, res, next) => {
        try {
            if (!state.initialized) {
                res.status(503).json({error: {message: 'Test discovery is still running. Please wait for the tree to finish updating.'}});
                return;
            }
            if (!state.initialization) {
                throw new Error('GUI initialization has not started');
            }

            await state.initialization;
            next();
        } catch (e) {
            res.status(INTERNAL_SERVER_ERROR).json({error: {message: (e as Error).message}});
        }
    });

    server.post<string, unknown, UpdateTimeTravelSettingsResponse, UpdateTimeTravelSettingsRequest>('/update-time-travel-settings', (req, res) => {
        try {
            if (toolAdapter.toolName !== ToolName.Testplane) {
                res.status(INTERNAL_SERVER_ERROR).json({error: {
                    message: 'Time travel configuration is only supported for Testplane'
                }});
                return;
            }

            const {useRecommendedSettings} = req.body;

            const tpAdapter = toolAdapter as TestplaneToolAdapter;
            const tpConfig = tpAdapter.config as TestplaneConfigAdapter;
            const TimeTravelMode = getTimeTravelModeEnumSafe();

            if (!TimeTravelMode) {
                res.status(INTERNAL_SERVER_ERROR).json({error: {
                    message: 'Time Travel is not supported in this version of Testplane'
                }});
                return;
            }

            if (useRecommendedSettings) {
                for (const browserId of tpConfig.browserIds) {
                    const browserConfig = tpConfig.getBrowserConfig(browserId);
                    if (!originalBrowserConfigs.has(browserId)) {
                        originalBrowserConfigs.set(browserId, {
                            timeTravel: browserConfig.timeTravel,
                            saveHistoryMode: browserConfig.saveHistoryMode
                        });
                    }

                    const timeTravel = {...browserConfig.timeTravel, mode: TimeTravelMode.On};
                    if (timeTravel.network) {
                        timeTravel.network = {...timeTravel.network, enabled: true};
                    }
                    browserConfig.timeTravel = timeTravel;
                    browserConfig.saveHistoryMode = 'all';
                }
            } else {
                for (const browserId of tpConfig.browserIds) {
                    const browserConfig = tpConfig.getBrowserConfig(browserId);
                    const originalConfig = originalBrowserConfigs.get(browserId);

                    if (originalConfig && originalConfig.timeTravel && originalConfig.saveHistoryMode) {
                        browserConfig.timeTravel = originalConfig.timeTravel;
                        browserConfig.saveHistoryMode = originalConfig.saveHistoryMode;
                    }
                }
            }

            res.status(OK).json({data: {
                browserFeatures: tpAdapter.browserFeatures
            }});
        } catch (e) {
            res.status(INTERNAL_SERVER_ERROR).json({error: {
                message: `Error updating time travel config: ${(e as Error).message}`
            }});
        }
    });

    server.post('/run', async (req, res) => {
        if (running) {
            res.status(CONFLICT).send('Tests are already running.');
            return;
        }

        running = true;
        stopAll = false;
        try {
            // do not wait for completion so that response does not hang and browser does not restart it by timeout
            const {tests, repeatCount} = req.body;
            res.sendStatus(OK);

            for (let i = 0; i < repeatCount; i++) {
                if (stopAll) {
                    app.sendClientEvent(ClientEvents.REPEAT_LEFT, {repeatLeft: 0});
                    break;
                }

                await app.run(tests, {retry: repeatCount === 1});
                app.sendClientEvent(ClientEvents.REPEAT_LEFT, {repeatLeft: repeatCount - i - 1});
            }
        } catch (e) {
            const message = `Error while trying to run tests: ${(e as Error).message}`;
            if (!res.headersSent) {
                res.status(INTERNAL_SERVER_ERROR).send(message);
                return;
            }
            logger.error(message);
            app.sendClientEvent(ClientEvents.REPEAT_LEFT, {repeatLeft: 0});
            app.sendClientEvent(ClientEvents.END, {});
        } finally {
            running = false;
        }
    });

    server.post('/run-custom-gui-action', async ({body: payload}, res) => {
        try {
            if (toolAdapter.toolName === ToolName.Testplane) {
                await (toolAdapter as TestplaneToolAdapter).runCustomGuiAction(payload);
            }

            res.sendStatus(OK);
        } catch (e) {
            res.status(INTERNAL_SERVER_ERROR).send(`Error while running custom gui action: ${(e as Error).message}`);
        }
    });

    server.post('/reference-data-to-update', (req, res) => {
        try {
            const data = app.getTestsDataToUpdateRefs(req.body);
            res.json(data);
        } catch (error) {
            res.status(INTERNAL_SERVER_ERROR).send({error: (error as Error).message});
        }
    });

    server.post('/update-reference', (req, res) => {
        app.updateReferenceImage(req.body)
            .then((updatedTests) => res.json(updatedTests))
            .catch(({message}) => res.status(INTERNAL_SERVER_ERROR).send({error: message}));
    });

    server.post('/undo-accept-images', (req, res) => {
        app.undoAcceptImages(req.body)
            .then((updated) => res.json(updated))
            .catch(({message}) => res.status(INTERNAL_SERVER_ERROR).send({error: message}));
    });

    server.post('/get-find-equal-diffs-data', (req, res) => {
        try {
            const data = app.getImageDataToFindEqualDiffs(req.body);
            res.json(data);
        } catch (e) {
            res.status(INTERNAL_SERVER_ERROR).send({error: (e as Error).message});
        }
    });

    server.post('/find-equal-diffs', async (req, res) => {
        try {
            const result = await app.findEqualDiffs(req.body);
            res.json(result);
        } catch (e) {
            res.status(INTERNAL_SERVER_ERROR).send({error: (e as Error).message});
        }
    });

    server.get('/running-test-data', async (req, res): Promise<void> => {
        if (toolAdapter.toolName !== ToolName.Testplane) {
            res.status(500).json({error: `Getting running test data supports only in Testplane tool`});
            return;
        }

        try {
            const {testPath, browserId} = req.query;
            const {getSnapshotHashWithoutAttempt, snapshotsInProgress} = await import('../adapters/event-handling/testplane/snapshots.js');

            if (!testPath || !browserId) {
                res.status(400).json({error: `Missing one of the required GET parameters: testPath or browserId. Received testPath: ${testPath}, browserId: ${browserId}`});
            }

            let parsedTestPath: string[];

            try {
                parsedTestPath = JSON.parse(testPath as string);
                if (!Array.isArray(parsedTestPath)) {
                    throw new Error('testPath must be a JSON string with an array');
                }
            } catch (error) {
                res.status(400).json({error: 'Invalid testPath format'});

                return;
            }

            const context = {testPath: parsedTestPath, browserId: browserId as string};
            const snapshotKey = getSnapshotHashWithoutAttempt(context);

            const snapshots = snapshotsInProgress[snapshotKey] || [];

            res.json({rrwebSnapshots: snapshots});
        } catch (error) {
            res.status(500).json({error: `Error while getting running test data: ${(error as Error).message}`});
        }
    });

    let testsWatcher: TestsWatcher | undefined;

    onExit(() => {
        testsWatcher?.close();
        void app.finalize();
        logger.log('server shutting down');
    });

    server.get('/refresh-tests', async (_req, res) => {
        try {
            const tree = await app.refreshTests();
            void treeCache.write(tree);
            res.json(tree satisfies GetInitResponse);
        } catch (e: unknown) {
            res.status(INTERNAL_SERVER_ERROR).send(`Error while refreshing tests: ${(e as Error).message}`);
        }
    });

    server.post('/stop', (_req, res) => {
        try {
            stopAll = true;
            // pass 0 to prevent terminating testplane process
            toolAdapter.halt(new Error('Tests were stopped by the user'), 0);
            res.sendStatus(OK);
        } catch (e) {
            res.status(INTERNAL_SERVER_ERROR).send(`Error while stopping tests: ${(e as Error).message}`);
        }
    });

    const {port: requestedPort, hostname} = args.cli.options;

    const {actualPort, hostnameForUrl} = await listenWithFallback({
        server,
        hostname,
        requestedPort
    });

    const listeningMessage = `GUI is running at ${chalk.cyan(`http://${hostnameForUrl}:${actualPort}`)}`;

    if (requestedPort !== undefined && actualPort !== requestedPort) {
        logger.log(`${listeningMessage}. This port was chosen because ${hostnameForUrl}:${requestedPort} is busy.`);
    } else {
        logger.log(listeningMessage);
    }

    const data = {url: `http://${hostnameForUrl}:${actualPort}`};
    state.cachedTree = treeCache.read();
    state.initialization = state.cachedTree.then(async () => {
        await app.initialize(progress => guiApi.initializationProgress(progress));
        if (args.cli.options.watch && toolAdapter.toolName === ToolName.Testplane) {
            const plan = toolAdapter.getTestsWatchPlan?.(args.paths, args.cli.tool);

            if (plan) {
                testsWatcher = TestsWatcher.create({app, plan, reportPath: reporterConfig.path});
                testsWatcher.start();
            }
        }

        state.initialized = true;
        state.cachedTree = undefined;
        void treeCache.write(app.data);
    });
    state.initialization.catch(() => undefined);

    await guiApi.serverListening(data);

    const ready = state.initialization.then(() => guiApi.serverReady(data));

    return {...data, ready};
};
