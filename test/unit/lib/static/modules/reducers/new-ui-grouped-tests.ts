import {patchTestsTree} from '@/static/modules/actions/lifecycle';
import {testsEnd} from '@/static/modules/actions/run-tests';
import {setCurrentGroupByExpression} from '@/static/modules/actions';
import type {Database} from '@gemini-testing/sql.js';
import reducer from '@/static/modules/reducers/new-ui-grouped-tests';
import {GroupByType} from '@/static/new-ui/types/store';
import {mkResultEntity, mkState} from '../../utils';

describe('New UI metadata grouping', () => {
    it('groups the first ML matches when a GUI run finishes', () => {
        const state = mkState({initialState: {}});
        state.tree.results.byId = {
            accepted: mkResultEntity('accepted', {metaInfo: {acceptedByML: true}}),
            normal: mkResultEntity('normal')
        };

        const updated = reducer(state, testsEnd({db: {} as Database}));
        const grouped = reducer(updated, setCurrentGroupByExpression({expressionIds: ['acceptedByML']}));
        const groups = Object.values(grouped.tree.groups.byId);

        assert.deepEqual(groups.find(group => group.label === 'true')?.resultIds, ['accepted']);
    });

    it('offers ML grouping when the first suppression arrives in a tree refresh', () => {
        const state = mkState({initialState: {}});
        const result = mkResultEntity('result', {metaInfo: {acceptedByML: true}});
        const empty = {addedIds: [], removedIds: [], byId: {}};
        const patch = patchTestsTree({
            affectedRootIds: [],
            affectedSuiteIds: [],
            suites: {...empty, allRootIds: []},
            images: empty,
            browsers: empty,
            results: {...empty, addedIds: [result.id], byId: {
                result: {
                    ...result,
                    suiteName: 'suite',
                    suiteUrl: '',
                    duration: 1,
                    history: [],
                    attachments: [],
                    multipleTabs: false,
                    screenshot: false
                }
            }}
        });

        const updated = reducer(state, patch);

        assert.deepInclude(updated.app.groupTestsData.availableExpressions, {
            id: 'acceptedByML', key: 'acceptedByML', type: GroupByType.Meta, sectionId: 'meta'
        });
        assert.strictEqual(reducer(updated, patch), updated);
    });
});
