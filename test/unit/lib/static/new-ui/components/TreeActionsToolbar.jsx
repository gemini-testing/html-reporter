import React from 'react';
import {MemoryRouter} from 'react-router-dom';
import {fireEvent, waitFor} from '@testing-library/react';
import thunk from 'redux-thunk';
import axios from 'axios';
import configureStore from 'redux-mock-store';
import {TreeActionsToolbar} from '@/static/new-ui/components/TreeActionsToolbar';
import {EditScreensFeature, RunTestsFeature, TestStatus} from '@/constants';
import {staticAccepterStageScreenshot} from '@/static/modules/actions';
import {mkState, renderWithStore} from '../../utils';

describe('<TreeActionsToolbar />', () => {
    const sandbox = sinon.sandbox.create();
    afterEach(() => sandbox.restore());

    const openMenu = ({gui = false, editable = true} = {}) => {
        const state = mkState({initialState: {
            gui,
            app: {availableFeatures: gui ? [EditScreensFeature, RunTestsFeature] : editable ? [EditScreensFeature] : [], isInitialized: true},
            staticImageAccepter: {enabled: !gui && editable},
            tree: {
                browsers: {byId: {chrome: {id: 'chrome', resultIds: ['result']}}, stateById: {chrome: {shouldBeShown: false}}},
                results: {byId: {result: {imageIds: ['ml', 'failure']}}},
                images: {byId: {
                    ml: {id: 'ml', status: TestStatus.SUCCESS, meta: {mlModel: 'default@1'}, diffImg: {path: 'diff.png'}, actualImg: {path: 'actual.png'}},
                    failure: {id: 'failure', status: TestStatus.FAIL}
                }}
            }
        }});
        const store = configureStore([thunk])(state);
        const ui = renderWithStore(<MemoryRouter><TreeActionsToolbar/></MemoryRouter>, store);

        fireEvent.click(ui.getAllByRole('button', {name: 'More tree actions'})[0]);
        return {ui, store};
    };

    it('should stage only ML-suppressed images from the More menu', async () => {
        const {ui, store} = openMenu();
        fireEvent.click(await ui.findByText('Accept all ML-suppressed diffs (1)'));

        assert.deepInclude(store.getActions(), staticAccepterStageScreenshot(['ml']));
    });

    it('should send only the ML matches to the GUI reference update', async () => {
        const post = sandbox.stub(axios, 'post').resolves({data: []});
        const {ui} = openMenu({gui: true});
        fireEvent.click(await ui.findByText('Accept all ML-suppressed diffs (1)'));

        await waitFor(() => assert.calledTwice(post));
        assert.calledWith(post.firstCall, '/reference-data-to-update', ['ml']);
        assert.calledWith(post.secondCall, '/update-reference', []);
    });

    it('should keep refresh and focus on the toolbar and out of the More menu', async () => {
        const {ui} = openMenu({gui: true});

        await ui.findByText(/Switch to (list|tree) view/);
        assert.isNotEmpty(ui.getAllByRole('button', {name: 'Refresh'}));
        assert.isNotEmpty(ui.getAllByRole('button', {name: 'Focus'}));
        assert.isNull(ui.queryByText('Refresh tests tree'));
        assert.isNull(ui.queryByText('Focus on active test'));
        assert.isNull(ui.queryByRole('button', {name: 'Diff highlights'}));
    });

    it('should omit the acceptance action in read-only reports', async () => {
        const {ui} = openMenu({editable: false});
        await ui.findByText(/Switch to (list|tree) view/);
        assert.isNull(ui.queryByText(/Accept all ML-suppressed/));
    });
});
