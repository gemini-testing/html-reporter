import React from 'react';
import {MemoryRouter} from 'react-router-dom';
import {TestSteps} from '@/static/new-ui/features/suites/components/TestSteps';
import {
    addBrowserToTree, addImageToTree, addResultToTree, mkBrowserEntity, mkConnectedComponent,
    mkEmptyTree, mkImageEntitySuccess, mkResultEntity
} from '../../../../../utils';

describe('<TestSteps />', () => {
    it('shows the green label beside the action while the saved screenshots are collapsed', () => {
        const tree = mkEmptyTree();
        addBrowserToTree({tree, browser: mkBrowserEntity('chrome')});
        addResultToTree({tree, result: mkResultEntity('result', {
            parentId: 'chrome', history: [{n: 'assertView', a: ['card']}]
        })});
        addImageToTree({tree, image: {
            ...mkImageEntitySuccess('card', {parentId: 'result'}),
            meta: {mlModel: 'default@1'},
            actualImg: {path: 'actual.png'},
            diffImg: {path: 'diff.png'}
        }});
        const app = {suitesPage: {currentBrowserId: 'chrome', currentTreeNodeId: 'chrome'}};

        const {getByText, queryByText, container} = mkConnectedComponent(
            <MemoryRouter><TestSteps/></MemoryRouter>, {initialState: {tree, app}}
        );

        assert.exists(getByText('assertView'));
        assert.isTrue(getByText('Accepted by ML').classList.contains('green'));
        assert.isNull(queryByText(/default@1/));
        assert.isNull(container.querySelector('img'));
    });
});
