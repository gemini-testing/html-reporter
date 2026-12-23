import actionNames from '../../action-names';
import {applyStateUpdate} from '../../utils/state';
import {
    GroupByErrorExpression,
    GroupByExpression,
    GroupByMetaExpression,
    GroupBySection,
    GroupByType,
    State
} from '@/static/new-ui/types/store';
import {SomeAction} from '@/static/modules/actions/types';
import {groupTests} from './utils';

const collectMetaExpressions = (
    results: Record<string, {metaInfo: Record<string, unknown>}>,
    existing: GroupByExpression[] = []
): GroupByMetaExpression[] => {
    const keys = new Set<string>();
    for (const result of Object.values(results)) {
        Object.keys(result.metaInfo ?? {}).forEach(key => keys.add(key));
    }
    existing.forEach(expression => keys.delete(expression.id));

    return Array.from(keys, key => ({id: key, type: GroupByType.Meta, sectionId: 'meta', key}));
};

export default (state: State, action: SomeAction): State => {
    switch (action.type) {
        case actionNames.INIT_GUI_REPORT:
        case actionNames.INIT_STATIC_REPORT: {
            const availableSections: GroupBySection[] = [{
                id: 'meta',
                label: 'Meta'
            }, {
                id: 'error',
                label: 'Error'
            }];

            const availableExpressions: GroupByExpression[] = collectMetaExpressions(state.tree.results.byId);

            availableExpressions.push({
                id: 'error-message',
                type: GroupByType.Error,
                sectionId: 'error'
            } satisfies GroupByErrorExpression);

            const preserveUiState = 'preserveUiState' in action.payload && action.payload.preserveUiState;
            const selectedExpressions = preserveUiState
                ? state.app.groupTestsData.currentExpressionIds.flatMap(id => availableExpressions.filter(expr => expr.id === id))
                : [];
            const nextState = applyStateUpdate(state, {
                app: {
                    groupTestsData: {
                        availableExpressions,
                        currentExpressionIds: selectedExpressions.map(expr => expr.id),
                        availableSections
                    }
                }
            });
            if (selectedExpressions.length) {
                const byId = groupTests(selectedExpressions, nextState.tree.results.byId, nextState.tree.images.byId, nextState.config.errorPatterns);
                return {...nextState, tree: {...nextState.tree, groups: {byId, allRootIds: Object.keys(byId)}}};
            }
            return nextState;
        }

        case actionNames.TESTS_END:
        case actionNames.PATCH_TESTS_TREE: {
            const {availableExpressions, currentExpressionIds: expressionIds} = state.app.groupTestsData;
            const results = action.type === actionNames.PATCH_TESTS_TREE ? action.payload.results.byId : state.tree.results.byId;
            const newExpressions = collectMetaExpressions(results, availableExpressions);
            const nextState = newExpressions.length
                ? applyStateUpdate(state, {app: {groupTestsData: {availableExpressions: [...availableExpressions, ...newExpressions]}}})
                : state;

            if (!expressionIds.length) {
                return nextState;
            }

            const expressions = expressionIds
                .map(id => nextState.app.groupTestsData.availableExpressions.find(expr => expr.id === id) as GroupByExpression);
            const groupsById = groupTests(expressions, state.tree.results.byId, state.tree.images.byId, state.config.errorPatterns);

            return Object.assign({}, nextState, {
                tree: Object.assign({}, state.tree, {
                    groups: {
                        byId: groupsById,
                        allRootIds: Object.keys(groupsById)
                    }
                })
            });
        }

        case actionNames.GROUP_TESTS_SET_CURRENT_EXPRESSION: {
            const newExpressionIds = action.payload.expressionIds;

            const groupByExpressions = newExpressionIds
                .map(id => state.app.groupTestsData.availableExpressions.find(expr => expr.id === id) as GroupByExpression);
            const groupsById = groupTests(groupByExpressions, state.tree.results.byId, state.tree.images.byId, state.config.errorPatterns);

            return Object.assign({}, state, {
                tree: Object.assign({}, state.tree, {
                    groups: {
                        byId: groupsById,
                        allRootIds: Object.keys(groupsById)
                    }
                }),
                app: Object.assign({}, state.app, {
                    groupTestsData: Object.assign({}, state.app.groupTestsData, {
                        currentExpressionIds: newExpressionIds
                    })
                })
            });
        }

        default:
            return state;
    }
};
