import React, {ReactNode, useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';

import {ClientEvents} from '@/gui/constants';
import {App} from './App';
import store from '../../modules/store';
import {
    finGuiReport,
    thunkInitGuiReport,
    setRefreshLoading, initGuiReport
} from '../../modules/actions';
import {setGuiServerConnectionStatus} from '@/static/modules/actions/gui-server-connection';
import actionNames from '@/static/modules/action-names';
import {EventSourceProvider, useEventSource} from '@/static/new-ui/providers/event-source';
import {type GuiWatchBuffer, patchTestsTree} from '@/static/modules/actions/lifecycle';
import {refreshSearch, search} from '@/static/modules/search';

const rootEl = document.getElementById('app') as HTMLDivElement;
const root = createRoot(rootEl);

function Gui(): ReactNode {
    const eventSource = useEventSource();

    useEffect(() => {
        if (!eventSource) {
            return;
        }

        const watchBuffer: GuiWatchBuffer = {pending: []};

        eventSource.addEventListener(ClientEvents.CONNECTED, (): void => {
            if (store.getState().app.isInitialized) {
                store.dispatch({type: actionNames.UPDATE_LOADING_VISIBILITY, payload: false});
            }

            store.dispatch(setGuiServerConnectionStatus({isConnected: true}));
        });

        eventSource.onerror = (): void => {
            store.dispatch({type: actionNames.UPDATE_LOADING_IS_IN_PROGRESS, payload: true});
            store.dispatch({type: actionNames.UPDATE_LOADING_TITLE, payload: 'Lost connection to Testplane UI server. Trying to reconnect'});
            store.dispatch({type: actionNames.UPDATE_LOADING_VISIBILITY, payload: true});

            store.dispatch(setGuiServerConnectionStatus({isConnected: false}));
        };

        eventSource.addEventListener(ClientEvents.TESTS_REFRESH_STARTED, () => {
            flushSync(() => {
                store.dispatch(setRefreshLoading(true));
            });
        });

        eventSource.addEventListener(ClientEvents.TESTS_REFRESHED, async (e) => {
            try {
                const data = JSON.parse(e.data);
                if (data) {
                    if (watchBuffer.pending) {
                        watchBuffer.pending.push(data);
                        return;
                    }
                    const {db} = store.getState();
                    if (!db) {
                        return;
                    }
                    if (data.replacement) {
                        store.dispatch(initGuiReport({...data.replacement, db, isNewUi: true}));
                    } else {
                        store.dispatch(patchTestsTree(data));
                    }

                    const getSearchOptions = (): {text: string; matchCase: boolean; useRegexFilter: boolean} => {
                        const {app: filters} = store.getState();

                        return {
                            text: filters.nameFilter || '',
                            matchCase: Boolean(filters.useMatchCaseFilter),
                            useRegexFilter: Boolean(filters.useRegexFilter)
                        };
                    };

                    if (data.replacement) {
                        const {text, matchCase, useRegexFilter} = getSearchOptions();

                        await search(text, matchCase, useRegexFilter, false, store.dispatch);
                    } else {
                        await refreshSearch(
                            store.getState().tree,
                            data,
                            getSearchOptions,
                            store.dispatch
                        );
                    }
                }
            } finally {
                store.dispatch(setRefreshLoading(false));
            }
        });

        eventSource.addEventListener(ClientEvents.TESTS_REFRESH_FAILED, () => {
            store.dispatch(setRefreshLoading(false));
        });
        store.dispatch(thunkInitGuiReport({
            isNewUi: true,
            eventSource,
            watchBuffer
        }));

        return () => {
            store.dispatch(finGuiReport());
        };
    }, [eventSource]);

    return <App/>;
}

root.render(<EventSourceProvider>
    <Gui />
</EventSourceProvider>);
