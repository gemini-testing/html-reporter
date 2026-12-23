import {useEffect} from 'react';
import {useDispatch, useSelector} from 'react-redux';
import {useToaster} from '@gravity-ui/uikit';
import {cancelQueuedTestRun} from '@/static/modules/actions/run-tests';
import type {State} from '@/static/new-ui/types/store';

const titles: Record<string, string> = {
    'gui-tree-cache': 'Updating the test tree',
    'queued-test-run-empty': 'Queued run skipped',
    initGuiReport: 'GUI initialization error',
    runTests: 'Could not start tests'
};

export function QueuedTestRunNotification(): null {
    const queuedTestRun = useSelector((state: State) => state.app.queuedTestRun);
    const notice = useSelector((state: State) => state.notifications.find(({id}) => Object.hasOwn(titles, id)));
    const dispatch = useDispatch();
    const toaster = useToaster();

    useEffect(() => {
        if (!notice) {
            return;
        }
        const isError = notice.status === 'error';
        const isPreview = notice.id === 'gui-tree-cache';
        toaster.add({
            name: notice.id,
            title: titles[notice.id],
            content: notice.message,
            theme: isError ? 'danger' : 'info',
            autoHiding: isError || isPreview ? false : notice.dismissAfter
        });

        return isPreview ? (): void => toaster.remove(notice.id) : undefined;
    }, [notice, toaster]);

    useEffect(() => {
        if (!queuedTestRun) {
            return;
        }
        const name = 'queued-test-run';
        toaster.add({
            name,
            title: 'Run queued',
            content: 'Tests will start automatically after initialization.',
            autoHiding: false,
            isClosable: false,
            actions: [{label: 'Cancel', onClick: () => dispatch(cancelQueuedTestRun())}]
        });
        return () => toaster.remove(name);
    }, [queuedTestRun, dispatch, toaster]);

    return null;
}
