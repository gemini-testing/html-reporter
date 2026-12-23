import axios from 'axios';
import {isEmpty} from 'lodash';

import performanceMarks from '@/constants/performance-marks';
import {
    connectToDatabase, Database, DbDetails, DbLoadResult,
    fetchDataFromDatabases,
    getMainDatabaseUrl,
    getSuitesTableRows,
    mergeDatabases
} from '@/db-utils/client';
import * as plugins from '@/static/modules/plugins';
import actionNames from '@/static/modules/action-names';
import {FinalStats, StaticTestsTreeBuilder} from '@/tests-tree-builder/static';
import {Action, AppThunk} from '@/static/modules/actions/types';
import {DataForStaticFile} from '@/server-utils';
import {GetInitResponse} from '@/gui/server';
import {Tree} from '@/tests-tree-builder/base';
import {BrowserItem} from '@/types';
import {createNotification, createNotificationError, dismissNotification} from '@/static/modules/actions/notifications';
import {setRefreshLoading} from '@/static/modules/actions/filters';
import {search} from '@/static/modules/search';
import {LocalStorageKey} from '@/constants/local-storage';
import * as localStorageWrapper from '@/static/modules/local-storage-wrapper';
import {updateTimeTravelSettings} from '../../new-ui/utils/api';
import {TimeTravelFeature} from '@/constants';
import type {TreePatch} from '@/tests-tree-builder/tree-patch';
import type {TestBranch} from '@/tests-tree-builder/gui';
import type {TestsTreeUpdate} from '@/gui/tool-runner';
import {ClientEvents} from '@/gui/constants/client-events';
import {cancelQueuedTestRun, setRepeatLeft, suiteBegin, testBegin, testResult, thunkRunQueuedTests, thunkTestsEnd} from './run-tests';

export type InitGuiReportAction = Action<typeof actionNames.INIT_GUI_REPORT, GetInitResponse & {db: Database | null; isNewUi?: boolean; preserveUiState?: boolean}>;
export const initGuiReport = (payload: InitGuiReportAction['payload']): InitGuiReportAction =>
    ({type: actionNames.INIT_GUI_REPORT, payload});

export type PatchTestsTreeAction = Action<typeof actionNames.PATCH_TESTS_TREE, TreePatch>;
export const patchTestsTree = (payload: TreePatch): PatchTestsTreeAction =>
    ({type: actionNames.PATCH_TESTS_TREE, payload});

export interface GuiWatchBuffer {
    pending: TestsTreeUpdate[] | null;
}

interface InitGuiReportData {
    isNewUi?: boolean;
    eventSource?: EventSource;
    watchBuffer?: GuiWatchBuffer;
}

// Another tab can start tests before this client finishes loading the database and plugins.
function subscribeToRuns(source: EventSource, dispatch: Parameters<AppThunk>[0], getState: Parameters<AppThunk>[1]): () => void {
    let pending: Array<() => void> | null = [];
    const on = (event: string, handle: (message: MessageEvent) => void): void => {
        source.addEventListener(event, (message: MessageEvent) => {
            if (pending) {
                pending.push(() => handle(message));
            } else {
                handle(message);
            }
        });
    };

    on(ClientEvents.BEGIN_SUITE, e => dispatch(suiteBegin(JSON.parse(e.data))));
    on(ClientEvents.REPEAT_LEFT, e => dispatch(setRepeatLeft(JSON.parse(e.data).repeatLeft)));
    on(ClientEvents.END, () => dispatch(thunkTestsEnd()));
    for (const event of [ClientEvents.BEGIN_STATE, ClientEvents.TEST_RESULT, ClientEvents.ERROR]) {
        on(event, e => {
            const branch: TestBranch = JSON.parse(e.data);
            if (getState().tree.browsers.byId[branch.result.parentId]) {
                dispatch(event === ClientEvents.BEGIN_STATE ? testBegin(branch) : testResult(branch));
            }
        });
    }

    return () => {
        pending?.forEach(handle => handle());
        pending = null;
    };
}

function applyInitialWatchUpdates(tree: Tree, updates: TestsTreeUpdate[]): Tree {
    for (const update of updates) {
        if ('replacement' in update) {
            tree = update.replacement.tree;
            continue;
        }

        for (const key of ['suites', 'browsers', 'results', 'images'] as const) {
            const collection = tree[key];
            const patch = update[key];
            for (const id of patch.removedIds) {
                delete collection.byId[id];
            }
            Object.assign(collection.byId, patch.byId);
            if (patch.removedIds.length || patch.addedIds.length) {
                // The HTTP snapshot may already include part of the SSE stream.
                const ids = new Set(collection.allIds);
                patch.removedIds.forEach(id => ids.delete(id));
                patch.addedIds.forEach(id => ids.add(id));
                collection.allIds = [...ids];
            }
        }
        tree.suites.allRootIds = update.suites.allRootIds;
    }
    tree.suites.byHash = Object.fromEntries(Object.values(tree.suites.byId).map(suite => [suite.hash, suite]));
    return tree;
}

export const thunkInitGuiReport = ({isNewUi, watchBuffer, eventSource}: InitGuiReportData = {}): AppThunk => {
    return async (dispatch, getState) => {
        performance?.mark?.(performanceMarks.JS_EXEC);
        const flushRuns = eventSource && subscribeToRuns(eventSource, dispatch, getState);
        let showingCache = false;
        try {
            let appState = await axios.get<GetInitResponse>('/init?cached=1');

            if (appState.data?.isCached) {
                try {
                    dispatch(initGuiReport({...appState.data, db: null, isNewUi}));
                    showingCache = true;
                    dispatch(createNotification('gui-tree-cache', 'info',
                        'Showing cached tests. Run will queue tests until initialization finishes.',
                        {dismissAfter: 0}));
                } catch (error) {
                    console.warn('Could not display the cached test tree', error);
                }
                if (watchBuffer?.pending) {
                    watchBuffer.pending.length = 0;
                }
                appState = await axios.get<GetInitResponse>('/init');
            }

            if (!appState.data) {
                throw new Error('Could not load app data. The report might be broken. Please check your project settings or try deleting results folder and relaunching UI server.');
            }

            if (appState.data.features.some(f => f.name === TimeTravelFeature.name)) {
                const ttUseRecommendedSettings = Boolean(localStorageWrapper.getItem(LocalStorageKey.TimeTravelUseRecommendedSettings, true));
                await updateTimeTravelSettings({useRecommendedSettings: ttUseRecommendedSettings});
            }

            const mainDatabaseUrl = getMainDatabaseUrl();
            const db = await connectToDatabase(mainDatabaseUrl.href);

            performance?.mark?.(performanceMarks.DBS_LOADED);

            await plugins.loadAll(appState.data.config);

            performance?.mark?.(performanceMarks.PLUGINS_LOADED);

            if (watchBuffer?.pending?.length) {
                appState.data.tree = applyInitialWatchUpdates(appState.data.tree, watchBuffer.pending);
            }
            dispatch(initGuiReport({...appState.data, db, isNewUi, ...(showingCache ? {preserveUiState: true} : {})}));
            flushRuns?.();
            if (showingCache) {
                dispatch(dismissNotification('gui-tree-cache'));
            }

            if (appState.data.customGuiError) {
                const {customGuiError} = appState.data;

                dispatch(createNotificationError('initGuiReport', {name: 'CustomGuiError', message: customGuiError?.response.data}));
                delete appState.data.customGuiError;
            }
        } catch (e: unknown) {
            eventSource?.close();
            if (showingCache) {
                dispatch(cancelQueuedTestRun());
                dispatch({type: actionNames.PROCESS_BEGIN});
                dispatch({type: actionNames.SET_AVAILABLE_FEATURES, payload: {features: []}});
                dispatch(dismissNotification('gui-tree-cache'));
            } else {
                dispatch({type: actionNames.UPDATE_LOADING_TITLE, payload: 'Failed to initialize Testplane UI'});
                dispatch({type: actionNames.UPDATE_LOADING_IS_IN_PROGRESS, payload: false});
                dispatch({type: actionNames.UPDATE_LOADING_VISIBILITY, payload: true});
            }
            const message = axios.isAxiosError<{error?: {message?: string}}>(e) && e.response?.data?.error?.message;
            dispatch(createNotificationError('initGuiReport', message ? new Error(message) : e as Error));
            return;
        } finally {
            if (watchBuffer) {
                watchBuffer.pending = null;
            }
        }

        if (showingCache) {
            if (isNewUi) {
                const {nameFilter, useMatchCaseFilter, useRegexFilter} = getState().app;
                if (nameFilter) {
                    void search(nameFilter, useMatchCaseFilter, useRegexFilter, false, dispatch);
                }
            }

            await dispatch(thunkRunQueuedTests());
        }
    };
};

export type InitStaticReportAction = Action<typeof actionNames.INIT_STATIC_REPORT,
    Partial<DataForStaticFile> & {
    db: Database;
    fetchDbDetails: DbDetails[],
    tree: Tree;
    stats: FinalStats | null;
    browsers: BrowserItem[];
    isNewUi?: boolean;
}>;
const initStaticReport = (payload: InitStaticReportAction['payload']): InitStaticReportAction =>
    ({type: actionNames.INIT_STATIC_REPORT, payload});

interface InitStaticReportData {
    isNewUi?: boolean;
}

export const thunkInitStaticReport = ({isNewUi}: InitStaticReportData = {}): AppThunk => {
    return async dispatch => {
        performance?.mark?.(performanceMarks.JS_EXEC);
        const dataFromStaticFile = (window as {data?: DataForStaticFile}).data || {} as Partial<DataForStaticFile>;

        let fetchDbDetails: DbDetails[] = [];
        let db = null;

        try {
            const mainDatabaseUrls = new URL('databaseUrls.json', window.location.href);
            const fetchDbResponses = await fetchDataFromDatabases([mainDatabaseUrls.href], (dbUrl: string, progress: number) => {
                dispatch({
                    type: actionNames.UPDATE_LOADING_PROGRESS,
                    payload: {[dbUrl]: progress}
                });
            }) as DbLoadResult[];

            performance?.mark?.(performanceMarks.DBS_LOADED);

            plugins.preloadAll(dataFromStaticFile.config);

            fetchDbDetails = fetchDbResponses.map(({url, status, data}) => ({url, status, success: !!data}));

            const dataForDbs = fetchDbResponses.map(({data}) => data).filter(data => data);

            db = await mergeDatabases(dataForDbs);

            performance?.mark?.(performanceMarks.DBS_MERGED);
        } catch (e: unknown) {
            dispatch(createNotificationError('thunkInitStaticReport', e as Error));
        }

        await plugins.loadAll(dataFromStaticFile.config);

        performance?.mark?.(performanceMarks.PLUGINS_LOADED);
        const testsTreeBuilder = StaticTestsTreeBuilder.create();

        if (!db || isEmpty(fetchDbDetails)) {
            dispatch(initStaticReport({...dataFromStaticFile, db, fetchDbDetails, tree: testsTreeBuilder.build([]).tree, stats: null, browsers: [], isNewUi}));

            return;
        }

        const suitesRows = getSuitesTableRows(db);

        performance?.mark?.(performanceMarks.DB_EXTRACTED_ROWS);

        const {tree, stats, browsers} = testsTreeBuilder.build(suitesRows);

        dispatch(initStaticReport({...dataFromStaticFile, db, fetchDbDetails, tree, stats, browsers, isNewUi}));
    };
};

export const thunkRefreshGuiReport = (): AppThunk => {
    return async (dispatch, getState) => {
        dispatch(setRefreshLoading(true));
        try {
            const {db} = getState();
            const response = await axios.get<GetInitResponse>('/refresh-tests');

            if (!response.data || !db) {
                throw new Error(`Could not refresh tests data: ${!response.data ? `empty response from /refresh-tests (status ${response.status})` : 'db is not initialized'}.`);
            }

            dispatch(initGuiReport({...response.data, db}));
        } catch (e: unknown) {
            dispatch(createNotificationError('thunkRefreshGuiReport', e as Error));
            dispatch(setRefreshLoading(false));
        }
    };
};

export type FinGuiReportAction = Action<typeof actionNames.FIN_GUI_REPORT>;
export const finGuiReport = (): FinGuiReportAction => ({type: actionNames.FIN_GUI_REPORT});

export type FinStaticReportAction = Action<typeof actionNames.FIN_STATIC_REPORT>;
export const finStaticReport = (): FinStaticReportAction => ({type: actionNames.FIN_STATIC_REPORT});

export type LifecycleAction =
    | InitGuiReportAction
    | PatchTestsTreeAction
    | InitStaticReportAction
    | FinGuiReportAction
    | FinStaticReportAction;
