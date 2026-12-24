import React from 'react';
import {render, RenderResult} from '@testing-library/react';
import proxyquire from 'proxyquire';
import sinon from 'sinon';

import {ClientEvents} from '@/gui/constants';
import type {ToolRunnerTree} from '@/gui/tool-runner';
import {BaseTestsTreeBuilder} from '@/tests-tree-builder/base';
import type {GuiWatchBuffer} from '@/static/modules/actions/lifecycle';
import actionNames from '@/static/modules/action-names';

describe('new UI GUI watch events', () => {
    it('should buffer refreshes until startup has committed, then handle live replacements', () => {
        const eventSource = new window.EventTarget();
        const db = {};
        const store = {
            getState: sinon.stub().returns({app: {}, db}),
            dispatch: sinon.stub()
        };
        const initialize = sinon.stub();
        let component: RenderResult | undefined;
        const renderGui = (element: React.ReactElement): void => {
            component = render(element);
        };

        proxyquire('lib/static/new-ui/app/gui', {
            'react-dom/client': {createRoot: () => ({render: renderGui})},
            './App': {'@noCallThru': true, App: () => null},
            '../../modules/store': {'@noCallThru': true, __esModule: true, default: store},
            '../../modules/actions': {thunkInitGuiReport: initialize},
            '@/static/new-ui/providers/event-source': {
                EventSourceProvider: React.Fragment,
                useEventSource: () => eventSource
            }
        });

        try {
            const buffer: GuiWatchBuffer = initialize.firstCall.args[0].watchBuffer;
            const update = {replacement: {tree: BaseTestsTreeBuilder.create().tree} as ToolRunnerTree};
            const notify = (): void => {
                eventSource.dispatchEvent(new window.MessageEvent(ClientEvents.TESTS_REFRESHED, {
                    data: JSON.stringify(update)
                }));
            };
            const liveUpdate = {
                type: actionNames.INIT_GUI_REPORT,
                payload: {...update.replacement, db, isNewUi: true}
            };

            notify();
            assert.deepEqual(buffer.pending, [update]);
            assert.neverCalledWith(store.dispatch, liveUpdate);

            buffer.pending = null;
            notify();
            assert.calledWith(store.dispatch, liveUpdate);
        } finally {
            component?.unmount();
        }
    });
});
