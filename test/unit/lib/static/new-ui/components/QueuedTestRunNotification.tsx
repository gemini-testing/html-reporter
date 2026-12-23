import React from 'react';
import {Provider} from 'react-redux';
import {act, render, screen} from '@testing-library/react';
import sinon from 'sinon';
import {ThemeProvider, Toaster, ToasterComponent, ToasterProvider} from '@gravity-ui/uikit';
import {QueuedTestRunNotification} from '@/static/new-ui/components/QueuedTestRunNotification';
import actionNames from '@/static/modules/action-names';
import {mkRealStore} from '../../utils';
import defaultState from '@/static/modules/default-state';
import type {State} from '@/static/new-ui/types/store';
import {createNotification, createNotificationError, dismissNotification} from '@/static/modules/actions/notifications';

describe('<QueuedTestRunNotification />', () => {
    it('should mark the cached preview until the fresh report arrives', () => {
        const store = mkRealStore({
            initialState: defaultState as State,
            middlewares: []
        });
        const toaster = new Toaster();
        const add = sinon.spy(toaster, 'add');
        const remove = sinon.spy(toaster, 'remove');
        const component = render(<ToasterProvider toaster={toaster}>
            <Provider store={store}><QueuedTestRunNotification /></Provider>
        </ToasterProvider>);

        act(() => {
            store.dispatch(createNotification('gui-tree-cache', 'info', 'Updating cached tests'));
        });
        assert.calledWithMatch(add, {
            name: 'gui-tree-cache',
            content: 'Updating cached tests',
            autoHiding: false
        });

        act(() => {
            store.dispatch(dismissNotification('gui-tree-cache'));
        });
        assert.calledWith(remove, 'gui-tree-cache');
        component.unmount();
    });

    for (const [description, message, action] of [
        ['initialization failure', 'Discovery failed', createNotificationError('initGuiReport', new Error('Discovery failed'))],
        ['empty queued selection', 'Selected tests disappeared', createNotification('queued-test-run-empty', 'info', 'Selected tests disappeared')],
        ['rejected run', '(409) Tests are already running.', createNotificationError('runTests', Object.assign(new Error(), {
            response: {
                status: 409,
                data: 'Tests are already running.'
            }
        }))]
    ] as const) {
        it(`should display the ${description} to the user`, () => {
            const store = mkRealStore({initialState: defaultState as State, middlewares: []});
            const component = render(<ThemeProvider>
                <ToasterProvider toaster={new Toaster()}>
                    <Provider store={store}><QueuedTestRunNotification /></Provider>
                    <ToasterComponent />
                </ToasterProvider>
            </ThemeProvider>);

            act(() => {
                store.dispatch(action);
            });

            assert.isNotNull(screen.queryByText(message));
            component.unmount();
        });
    }

    it('should offer cancellation and remove the notification when the queue is cleared', () => {
        const store = mkRealStore({initialState: defaultState as State, middlewares: []});
        const toaster = new Toaster();
        const add = sinon.spy(toaster, 'add');
        const remove = sinon.spy(toaster, 'remove');
        const component = render(<ToasterProvider toaster={toaster}>
            <Provider store={store}><QueuedTestRunNotification /></Provider>
        </ToasterProvider>);

        assert.notCalled(add);
        act(() => {
            store.dispatch({type: actionNames.QUEUE_TEST_RUN, payload: {tests: [], repeatCount: 1}});
        });

        assert.calledOnce(add);
        const notification = add.firstCall.args[0];
        assert.isFalse(notification.autoHiding);
        assert.equal(notification.actions?.[0].label, 'Cancel');
        act(() => {
            notification.actions?.[0].onClick();
        });

        assert.isNull(store.getState().app.queuedTestRun);
        assert.isFalse(store.getState().running);
        assert.calledWith(remove, 'queued-test-run');
        component.unmount();
    });
});
