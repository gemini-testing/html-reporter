import React from 'react';
import {MemoryRouter} from 'react-router-dom';
import {fireEvent, waitFor} from '@testing-library/react';
import axios from 'axios';
import configureStore from 'redux-mock-store';
import thunk from 'redux-thunk';
import {EditScreensFeature, TestStatus} from '@/constants';
import {staticAccepterStageScreenshot} from '@/static/modules/actions';
import {isAcceptable} from '@/static/modules/utils';
import {AcceptButton} from '@/static/new-ui/components/AcceptButton';
import {mkState, renderWithStore} from '../../utils';

describe('<AcceptButton />', () => {
    const sandbox = sinon.sandbox.create();
    const match = {id: 'photo', status: TestStatus.SUCCESS, meta: {mlModel: 'default@1'}, diffImg: {path: 'diff.png'}, actualImg: {path: 'photo.png'}};

    afterEach(() => sandbox.restore());

    const renderButton = ({image = match, gui = true, editable = true} = {}) => {
        const state = mkState({initialState: {
            gui,
            app: {availableFeatures: editable ? [EditScreensFeature] : []},
            staticImageAccepter: {enabled: !gui && editable},
            tree: {images: {byId: {photo: image, ticket: {...match, id: 'ticket'}}}}
        }});
        const store = configureStore([thunk])(state);
        const ui = renderWithStore(<MemoryRouter><AcceptButton imageId="photo" /></MemoryRouter>, store);

        return {ui, store};
    };

    it('can accept one ML match without including it in ordinary bulk acceptance', async () => {
        const post = sandbox.stub(axios, 'post').resolves({data: []});
        const {ui} = renderButton();

        fireEvent.click(ui.getByRole('button', {name: /Accept/}));

        await waitFor(() => assert.calledTwice(post));
        assert.calledWith(post.firstCall, '/reference-data-to-update', ['photo']);
        assert.calledWith(post.secondCall, '/update-reference', []);
        assert.isFalse(isAcceptable(match));
    });

    it('stages only the chosen ML match in editable static reports', () => {
        const {ui, store} = renderButton({gui: false});

        fireEvent.click(ui.getByRole('button', {name: /Accept/}));

        assert.deepInclude(store.getActions(), staticAccepterStageScreenshot(['photo']));
    });

    for (const [description, options] of [
        ['ordinary passes', {image: {...match, meta: undefined, diffImg: undefined}}],
        ['missing actual images', {image: {...match, actualImg: undefined}}],
        ['read-only reports', {gui: false, editable: false}]
    ]) {
        it('omits Accept for ' + description, () => {
            const {ui} = renderButton(options);

            assert.isNull(ui.queryByRole('button', {name: /Accept/}));
        });
    }
});
