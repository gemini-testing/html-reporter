import axios from 'axios';

import type {Database} from '@gemini-testing/sql.js';
import actionNames from '@/static/modules/action-names';
import {Action, AppThunk} from '@/static/modules/actions/types';
import {TestSpec} from '@/adapters/tool/types';
import {connectToDatabase, getMainDatabaseUrl} from '@/db-utils/client';
import {createNotification, createNotificationError, dismissNotification} from '@/static/modules/actions/notifications';
import {TestBranch} from '@/tests-tree-builder/gui';
import {TestStatus} from '@/constants';
import {hasBrowsers, RunOptions, State} from '@/static/new-ui/types/store';

type QueuedTestRun = NonNullable<State['app']['queuedTestRun']>;
type QueueTestRunAction = Action<typeof actionNames.QUEUE_TEST_RUN, QueuedTestRun>;
type ClearQueuedTestRunAction = Action<typeof actionNames.CLEAR_QUEUED_TEST_RUN>;

export const cancelQueuedTestRun = (): AppThunk => async (dispatch, getState) => {
    if (!getState().app.queuedTestRun) {
        return;
    }
    dispatch({type: actionNames.CLEAR_QUEUED_TEST_RUN});
    dispatch(dismissNotification('queued-test-run'));
};

export type RunTestAction = Action<typeof actionNames.RETRY_TEST>;
export const runTest = (): RunTestAction => ({type: actionNames.RETRY_TEST});
export const setRepeatCount = (repeatCount: number): Action<typeof actionNames.SET_REPEAT_COUNT, {repeatCount: number}> => ({type: actionNames.SET_REPEAT_COUNT, payload: {repeatCount}});
export const setRepeatLeft = (repeatLeft: number): Action<typeof actionNames.SET_REPEAT_LEFT, {repeatLeft: number}> => ({type: actionNames.SET_REPEAT_LEFT, payload: {repeatLeft}});
export const setRunOptions = (runOptions: RunOptions): Action<typeof actionNames.SET_RUN_OPTIONS, {runOptions: RunOptions}> => ({type: actionNames.SET_RUN_OPTIONS, payload: {runOptions}});

export const thunkRunTests = ({tests, repeatCount: requestedRepeatCount}: {tests?: TestSpec[]; repeatCount?: number} = {}): AppThunk => {
    return async (dispatch, getState) => {
        if (tests?.length === 0) {
            return;
        }

        const state = getState();
        const repeatCount = requestedRepeatCount ?? state.repeatCount;

        if (state.app?.isGuiInitializing) {
            if (!state.app.queuedTestRun) {
                dispatch({type: actionNames.QUEUE_TEST_RUN, payload: {tests: tests?.map(test => ({...test})) ?? [], repeatCount}});
                dispatch(createNotification('queued-test-run', 'info',
                    'Run queued. Tests will start automatically after initialization. Press Stop to cancel.',
                    {dismissAfter: 0}));
            }
            return;
        }

        dispatch(runTest());
        try {
            await axios.post('/run', {tests: tests ?? [], repeatCount});
        } catch (e) {
            dispatch({type: actionNames.CLEAR_QUEUED_TEST_RUN});
            dispatch(createNotificationError('runTests', e as Error));
        }
    };
};

export type RunAllTestsAction = Action<typeof actionNames.RUN_ALL_TESTS>;
export const runAllTests = (): RunAllTestsAction => ({type: actionNames.RUN_ALL_TESTS});

export const thunkRunAllTests = (): AppThunk => {
    return async (dispatch, getState) => {
        if (!getState()?.app?.isGuiInitializing) {
            dispatch(runAllTests());
        }
        await dispatch(thunkRunTests());
    };
};

export const thunkRunQueuedTests = (): AppThunk => async (dispatch, getState) => {
    const {app: {queuedTestRun, isGuiInitializing}, tree} = getState();
    if (!queuedTestRun || isGuiInitializing) {
        return;
    }
    dispatch(cancelQueuedTestRun());
    if (!queuedTestRun.tests.length) {
        dispatch(runAllTests());
        await dispatch(thunkRunTests({repeatCount: queuedTestRun.repeatCount}));
        return;
    }

    const tests = queuedTestRun.tests.filter(({testName, browserName}) => {
        const suite = tree.suites.byId[testName];
        if (!suite || !hasBrowsers(suite)) {
            return false;
        }

        return suite.browserIds.some(id => {
            const browser = tree.browsers.byId[id];
            if (browser?.name !== browserName) {
                return false;
            }

            const lastResult = tree.results.byId[browser.resultIds[browser.resultIds.length - 1]];
            // A skipped execution with a duration or error is a muted result, not a discovery skip.
            return lastResult?.status !== TestStatus.SKIPPED || Boolean(lastResult.duration || lastResult.error);
        });
    });
    if (!tests.length) {
        dispatch(createNotification('queued-test-run-empty', 'info', 'None of the selected tests can be run after initialization.'));
        return;
    }

    await dispatch(thunkRunTests({tests, repeatCount: queuedTestRun.repeatCount}));
};

export type RunFailedTestsAction = Action<typeof actionNames.RUN_FAILED_TESTS>;
export const runFailedTests = (): RunFailedTestsAction => ({type: actionNames.RUN_FAILED_TESTS});

export const thunkRunFailedTests = ({tests}: {tests: TestSpec[]}): AppThunk => {
    return async (dispatch) => {
        if (!tests.length) {
            return;
        }

        dispatch(runFailedTests());
        await dispatch(thunkRunTests({tests}));
    };
};

export type RunSuiteAction = Action<typeof actionNames.RETRY_SUITE>;
export const runSuite = (): RunSuiteAction => ({type: actionNames.RETRY_SUITE});

export const thunkRunSuite = ({tests}: {tests: TestSpec[]}): AppThunk => {
    return async (dispatch) => {
        if (!tests.length) {
            return;
        }

        dispatch(runSuite());
        await dispatch(thunkRunTests({tests}));
    };
};

export const thunkRunTest = ({test}: {test: TestSpec}): AppThunk => {
    return async (dispatch) => {
        dispatch(runTest());
        await dispatch(thunkRunTests({tests: [test]}));
    };
};

export type StopTestsAction = Action<typeof actionNames.STOP_TESTS>;
export const stopTests = (): StopTestsAction => ({type: actionNames.STOP_TESTS});

export const thunkStopTests = (): AppThunk => {
    return async (dispatch, getState) => {
        if (getState().app?.queuedTestRun) {
            await dispatch(cancelQueuedTestRun());
            return;
        }
        try {
            await axios.post('/stop');
            dispatch(stopTests());
        } catch (e) {
            // TODO: report error via notifications
            console.error('Error while stopping tests:', e);
        }
    };
};

export type TestsEndAction = Action<typeof actionNames.TESTS_END, {
    db: Database;
}>;
export const testsEnd = (payload: TestsEndAction['payload']): TestsEndAction => ({type: actionNames.TESTS_END, payload});

export const thunkTestsEnd = (): AppThunk => {
    return async (dispatch) => {
        try {
            const mainDatabaseUrl = getMainDatabaseUrl();
            const db = await connectToDatabase(mainDatabaseUrl.href);

            dispatch(testsEnd({db}));
        } catch (e: unknown) {
            dispatch(createNotificationError('testsEnd', e as Error));
        }
    };
};

export type SuiteBeginAction = Action<typeof actionNames.SUITE_BEGIN, {
    suiteId: string;
    status: TestStatus.RUNNING;
}>;
export const suiteBegin = (payload: SuiteBeginAction['payload']): SuiteBeginAction => ({type: actionNames.SUITE_BEGIN, payload});

export type TestBeginAction = Action<typeof actionNames.TEST_BEGIN, TestBranch>;
export const testBegin = (payload: TestBeginAction['payload']): TestBeginAction => ({type: actionNames.TEST_BEGIN, payload});

export type TestResultAction = Action<typeof actionNames.TEST_RESULT, TestBranch>;
export const testResult = (payload: TestResultAction['payload']): TestResultAction => ({type: actionNames.TEST_RESULT, payload});

export type RunTestsAction =
    | QueueTestRunAction
    | ClearQueuedTestRunAction
    | RunAllTestsAction
    | RunFailedTestsAction
    | RunSuiteAction
    | RunTestAction
    | StopTestsAction
    | TestsEndAction
    | SuiteBeginAction
    | TestBeginAction
    | TestResultAction;
