import React from 'react';
import {act, render} from '@testing-library/react';
import {Provider} from 'react-redux';
import {RunTestsFeature} from '@/constants';
import {RunTestButton} from '@/static/new-ui/components/RunTest';
import actionNames from '@/static/modules/action-names';
import {mkRealStore, mkState} from '../../utils';

describe('<RunTestButton />', () => {
    it('should hide the mounted button when discovery fails during preview', () => {
        const initialState = mkState({initialState: {app: {availableFeatures: [RunTestsFeature]}}});
        const store = mkRealStore({
            initialState,
            middlewares: []
        });
        const ui = render(<Provider store={store}><RunTestButton browser={null} /></Provider>);
        assert.exists(ui.getByTestId('run-test'));

        act(() => {
            store.dispatch({
                type: actionNames.SET_AVAILABLE_FEATURES,
                payload: {features: []}
            });
        });
        assert.isNull(ui.queryByTestId('run-test'));
    });
});
