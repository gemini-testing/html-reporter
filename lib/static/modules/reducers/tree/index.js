import {isEmpty, get, isEqual} from 'lodash';
import {produce} from 'immer';
import actionNames from '../../action-names';
import {
    initSuitesState, changeAllSuitesState, changeSuiteState, updateSuitesStatus, getFailedRootSuiteIds,
    updateAllSuitesStatus, updateParentSuitesStatus, calcSuitesShowness, calcAffectedSuitesShowness,
    calcSuitesOpenness, failSuites, updateParentsChecked
} from './nodes/suites';
import {
    initBrowsersState, changeAllBrowsersState, changeBrowserState, getBrowserParentId,
    calcBrowsersShowness, calcBrowsersOpenness, setBrowsersLastRetry
} from './nodes/browsers';
import {initResultsState, changeAllResultsState, changeResultState, addResult, removeResult} from './nodes/results';
import {
    initImagesState, changeAllImagesState, changeImageState, addImages, calcImagesOpenness, changeImageStatus
} from './nodes/images';
import {ViewMode} from '../../../../constants/view-modes';
import {EXPAND_RETRIES} from '../../../../constants/expand-modes';
import {COMMITED, FAIL, STAGED, TestStatus} from '../../../../constants/test-statuses';
import {determineStatus, isAcceptedByML, isCommitedStatus, isStagedStatus, isSuccessStatus} from '../../../../common-utils';
import {applyStateUpdate, ensureDiffProperty, getUpdatedProperty} from '../../utils/state';
import {changeNodeState, getStaticAccepterStateNameImages, resolveUpdatedStatuses, updateImagesStatus} from './helpers';
import * as staticImageAccepter from '../../static-image-accepter';
import {CHECKED, UNCHECKED} from '@/constants/checked-statuses';
import {initSearch} from '@/static/modules/search';

export default ((state, action) => {
    const diff = {tree: {}};

    switch (action.type) {
        case actionNames.INIT_GUI_REPORT:
        case actionNames.INIT_STATIC_REPORT: {
            const {tree} = action.payload;
            const {filteredBrowsers} = state.app;

            tree.suites.failedRootIds = getFailedRootSuiteIds(tree.suites);

            tree.suites.stateById = {};
            tree.browsers.stateById = {};
            tree.results.stateById = {};
            tree.images.stateById = {};

            tree.groups = {
                byId: {},
                allRootIds: []
            };

            updateAllSuitesStatus(tree, filteredBrowsers);
            initNodesStates({tree, view: state.view, app: state.app});
            if (action.payload.preserveUiState) {
                // Preserve only user selections; derive statuses and visibility from the fresh tree.
                for (const kind of ['suites', 'browsers', 'results', 'images']) {
                    for (const id of tree[kind].allIds) {
                        const previous = state.tree[kind].stateById[id];
                        if (!previous) {
                            continue;
                        }
                        const current = tree[kind].stateById[id];
                        if (previous.shouldBeOpened !== undefined) {
                            current.shouldBeOpened = previous.shouldBeOpened;
                        }
                        if (kind === 'browsers' && current.shouldBeShown && previous.checkStatus === CHECKED) {
                            current.checkStatus = CHECKED;
                        }
                    }
                }
                updateParentsChecked(tree, [...new Set(tree.browsers.allIds.map(id => tree.browsers.byId[id].parentId))]);
            }
            resolveUpdatedStatuses(tree.results.byId, tree.images.byId, tree.suites.byId);

            if (staticImageAccepter.checkIsEnabled(state.config?.staticImageAccepter, state.gui)) {
                const imageIdsArray = staticImageAccepter.getLocalStorageCommitedImageIds();

                updateImagesStatus({tree, view: state.view, app: state.app, imageIdsArray, newStatus: COMMITED});
            }

            initSearch(tree);

            return {...applyStateUpdate(state, {
                app: {
                    isNewUi: action.payload.isNewUi
                }
            }), tree};
        }

        case actionNames.PATCH_TESTS_TREE: {
            const nextState = produce(state, (draft) => {
                const {tree, view, app} = draft;
                const patch = action.payload;

                applyTreePatch(tree, patch);
                tree.lastPatch = patch;

                patch.results.addedIds.forEach((resultId) => {
                    changeResultState({tree, resultId, state: {matchedSelectedGroup: false}});
                });
                if (patch.images.addedIds.length) {
                    calcImagesOpenness({tree, expand: view.expand, imageIds: patch.images.addedIds});
                }

                const affectedBrowserIds = Object.keys(patch.browsers.byId);
                affectedBrowserIds.forEach((browserId) => {
                    if (patch.browsers.addedIds.includes(browserId)) {
                        changeBrowserState(tree, browserId, {checkStatus: UNCHECKED});
                    }
                    setBrowsersLastRetry(tree, browserId);
                });

                if (affectedBrowserIds.length) {
                    if (view.keyToGroupTestsBy) {
                        affectedBrowserIds.forEach(browserId => changeBrowserState(tree, browserId, {shouldBeShown: false}));
                    } else {
                        calcBrowsersShowness({tree, view, app, browserIds: affectedBrowserIds});
                    }
                    calcBrowsersOpenness({tree, expand: view.expand, browserIds: affectedBrowserIds});
                }

                patch.suites.addedIds.forEach((suiteId) => {
                    changeSuiteState(tree, suiteId, {checkStatus: UNCHECKED});
                });

                const existingAffectedSuiteIds = patch.affectedSuiteIds.filter(suiteId => tree.suites.byId[suiteId]);
                const deepestAffectedSuiteIds = existingAffectedSuiteIds
                    .filter(suiteId => !tree.suites.byId[suiteId].suiteIds?.some(childId => existingAffectedSuiteIds.includes(childId)));
                updateParentSuitesStatus(tree, deepestAffectedSuiteIds, app.filteredBrowsers);
                if (view.keyToGroupTestsBy) {
                    patch.suites.addedIds.forEach(suiteId => changeSuiteState(tree, suiteId, {shouldBeShown: false}));
                } else {
                    calcAffectedSuitesShowness({tree, suiteIds: existingAffectedSuiteIds});
                }
                const affectedSuiteIds = Object.keys(patch.suites.byId);
                if (affectedSuiteIds.length) {
                    calcSuitesOpenness({tree, expand: view.expand, suiteIds: affectedSuiteIds});
                }
                tree.suites.failedRootIds = getFailedRootSuiteIds(tree.suites);
            });

            return nextState;
        }

        case actionNames.RUN_ALL_TESTS: {
            const {tree} = state;

            ensureDiffProperty(diff, ['tree', 'suites', 'byId']);

            tree.suites.allIds.forEach((suiteId) => {
                diff.tree.suites.byId[suiteId] = {status: TestStatus.QUEUED};
            });

            return applyStateUpdate(state, diff);
        }

        case actionNames.TOGGLE_SUITE_SECTION: {
            const {suiteId, shouldBeOpened} = action.payload;

            changeSuiteState(state.tree, suiteId, {shouldBeOpened}, diff.tree);

            return applyStateUpdate(state, diff);
        }

        case actionNames.TOGGLE_BROWSER_SECTION: {
            const {browserId, shouldBeOpened} = action.payload;

            changeBrowserState(state.tree, browserId, {shouldBeOpened}, diff.tree);

            return applyStateUpdate(state, diff);
        }

        case actionNames.TOGGLE_STATE_RESULT: {
            const {imageId, shouldBeOpened} = action.payload;

            changeImageState(state.tree, imageId, {shouldBeOpened}, diff.tree);

            return applyStateUpdate(state, diff);
        }

        case actionNames.CHANGE_TEST_RETRY: {
            const {browserId, retryIndex} = action.payload;
            const browserState = {retryIndex};

            if (state.view.keyToGroupTestsBy) {
                browserState.lastMatchedRetryIndex = null;
            }

            const treeNodeId = action.payload.suitesPage?.treeNodeId;
            if (treeNodeId) {
                diff.ui = {
                    suitesPage: {
                        retryIndexByTreeNodeId: {
                            [treeNodeId]: retryIndex
                        }
                    }
                };
            }

            changeBrowserState(state.tree, browserId, browserState, diff.tree);

            return applyStateUpdate(state, diff);
        }

        case actionNames.BROWSERS_SELECTED: {
            const {tree, view, app} = state;
            const filteredBrowsers = isEmpty(app.filteredBrowsers)
                ? state.browsers.map(({id}) => ({id, versions: []}))
                : app.filteredBrowsers;

            updateAllSuitesStatus(tree, filteredBrowsers, diff.tree);
            calcBrowsersShowness({tree, view, app, diff: diff.tree});
            calcSuitesShowness({tree, diff: diff.tree});

            return applyStateUpdate(state, diff);
        }

        case actionNames.CHANGE_VIEW_MODE:
        case actionNames.VIEW_UPDATE_FILTER_BY_NAME:
        case actionNames.VIEW_SET_FILTER_MATCH_CASE:
        case actionNames.VIEW_SET_FILTER_USE_REGEX:
        case actionNames.VIEW_SET_STRICT_MATCH_FILTER: {
            const {tree, view, app} = state;

            calcBrowsersShowness({tree, view, app, diff: diff.tree});
            calcSuitesShowness({tree, diff: diff.tree});

            return applyStateUpdate(state, diff);
        }

        case actionNames.VIEW_EXPAND_ALL: {
            changeAllNodesState(state.tree, {shouldBeOpened: true}, diff.tree);

            return applyStateUpdate(state, diff);
        }

        case actionNames.VIEW_COLLAPSE_ALL: {
            changeAllNodesState(state.tree, {shouldBeOpened: false}, diff.tree);

            return applyStateUpdate(state, diff);
        }

        case actionNames.VIEW_EXPAND_ERRORS:
        case actionNames.VIEW_EXPAND_RETRIES: {
            const {tree, view} = state;

            calcSuitesOpenness({tree, expand: view.expand, diff: diff.tree});
            calcBrowsersOpenness({tree, expand: view.expand, diff: diff.tree});
            calcImagesOpenness({tree, expand: view.expand, diff: diff.tree});

            return applyStateUpdate(state, diff);
        }

        case actionNames.SELECT_ALL: {
            changeVisibleNodesCheckStatus(state.tree, {checkStatus: CHECKED}, diff.tree);

            return applyStateUpdate(state, diff);
        }

        case actionNames.DESELECT_ALL: {
            changeVisibleNodesCheckStatus(state.tree, {checkStatus: UNCHECKED}, diff.tree);

            return applyStateUpdate(state, diff);
        }

        case actionNames.CLOSE_SECTIONS: {
            const closeImageIds = action.payload;

            closeImageIds.forEach((imageId) => {
                changeImageState(state.tree, imageId, {shouldBeOpened: false}, diff.tree);
            });

            return applyStateUpdate(state, diff);
        }

        case actionNames.TOGGLE_TESTS_GROUP: {
            const {browserIds, resultIds, isActive} = action.payload;
            const {tree, view, app} = state;

            if (!isActive) {
                changeAllBrowsersState(tree, {shouldBeShown: false, lastMatchedRetryIndex: null}, diff.tree);
                changeAllSuitesState(tree, {shouldBeShown: false}, diff.tree);
                changeAllResultsState(tree, {matchedSelectedGroup: false}, diff.tree);

                return applyStateUpdate(state, diff);
            }

            calcBrowsersShowness({tree, view, app, browserIds, diff: diff.tree});

            tree.browsers.allIds.forEach((browserId) => {
                const shouldBeShown = getUpdatedProperty(tree, diff.tree, ['browsers', 'stateById', browserId, 'shouldBeShown']);

                if (!shouldBeShown) {
                    return;
                }

                if (!browserIds.includes(browserId)) {
                    return changeBrowserState(tree, browserId, {shouldBeShown: false}, diff.tree);
                }

                const broResultIds = tree.browsers.byId[browserId].resultIds;
                let lastMatchedRetryIndex = broResultIds.length - 1;

                broResultIds.forEach((resultId, ind) => {
                    if (!resultIds.includes(resultId)) {
                        changeResultState({tree, resultId, state: {matchedSelectedGroup: false}, diff: diff.tree});
                        return;
                    }

                    lastMatchedRetryIndex = ind;
                    changeResultState({tree, resultId, state: {matchedSelectedGroup: true}, diff: diff.tree});
                });

                changeBrowserState(tree, browserId, {lastMatchedRetryIndex}, diff.tree);
            });

            calcSuitesShowness({tree, diff: diff.tree});

            return applyStateUpdate(state, diff);
        }

        case actionNames.GROUP_TESTS_BY_KEY: {
            const {tree, view, app} = state;

            changeAllResultsState(tree, {matchedSelectedGroup: false}, diff.tree);

            calcBrowsersShowness({tree, view, app, diff: diff.tree});
            calcSuitesShowness({tree, diff: diff.tree});
            changeAllBrowsersState(tree, {lastMatchedRetryIndex: null}, diff.tree);

            return applyStateUpdate(state, diff);
        }

        case actionNames.STATIC_ACCEPTER_STAGE_SCREENSHOT: {
            const {tree, view, staticImageAccepter, app} = state;
            const imageIdsToStage = action.payload;

            const stateNameImages = getStaticAccepterStateNameImages(imageIdsToStage, staticImageAccepter);
            const stagedImages = stateNameImages.filter(image => isStagedStatus(tree.images.byId[image.id].status));
            const stagedImageOriginalStatuses = stagedImages.map(image => ({
                id: image.id,
                status: staticImageAccepter.acceptableImages[image.id].originalStatus
            }));

            const images = imageIdsToStage.map(id => ({id, status: STAGED})).concat(stagedImageOriginalStatuses);

            updateImagesStatus({tree, view, app, images, diff: diff.tree});

            return applyStateUpdate(state, diff);
        }

        case actionNames.STATIC_ACCEPTER_UNSTAGE_SCREENSHOT: {
            const {tree, view} = state;
            const imageIdsToUnstage = action.payload;

            const failedBrowserIds = [];
            const failedSuiteIds = [];
            const imageIds = [];

            for (const imageId of imageIdsToUnstage) {
                const originalStatus = get(state, ['staticImageAccepter', 'acceptableImages', imageId, 'originalStatus']);

                changeImageStatus(tree, imageId, originalStatus, diff.tree);
                // Unstaging a suppressed diff only restores its original success.
                if (isSuccessStatus(originalStatus)) {
                    continue;
                }

                const failedResultId = tree.images.byId[imageId].parentId;
                const failedBrowserId = tree.results.byId[failedResultId].parentId;
                const failedSuiteId = tree.browsers.byId[failedBrowserId].parentId;

                ensureDiffProperty(diff, ['tree', 'results', 'byId']);

                changeNodeState(tree.results.byId, failedResultId, {status: FAIL}, diff.tree.results.byId);

                failedBrowserIds.push(failedBrowserId);
                failedSuiteIds.push(failedSuiteId);
                imageIds.push(imageId);
            }

            if (!imageIds.length) {
                return applyStateUpdate(state, diff);
            }

            failSuites(tree, failedSuiteIds, diff.tree);

            calcSuitesOpenness({tree, expand: view.expand, suiteIds: failedSuiteIds, diff: diff.tree});
            calcBrowsersOpenness({tree, expand: view.expand, browserIds: failedBrowserIds, diff: diff.tree});
            calcImagesOpenness({tree, expand: view.expand, imageIds, diff: diff.tree});

            calcBrowsersShowness({tree, view, app: state.app, browserIds: failedBrowserIds, diff: diff.tree});
            calcSuitesShowness({tree, suiteIds: failedSuiteIds, diff: diff.tree});

            return applyStateUpdate(state, diff);
        }

        case actionNames.STATIC_ACCEPTER_COMMIT_SCREENSHOT: {
            const {tree, view, staticImageAccepter, app} = state;
            const imageIdsToCommit = action.payload;
            const stateNameImageIds = imageIdsToCommit.map(imageId => staticImageAccepter.acceptableImages[imageId].stateNameImageId);
            const relevantImages = Object.values(staticImageAccepter.acceptableImages).filter(image => stateNameImageIds.includes(image.stateNameImageId));
            const commitedImages = relevantImages.filter(image => isCommitedStatus(tree.images.byId[image.id].status));
            const commitedImageOriginalStatuses = commitedImages.map(image => ({
                id: image.id,
                status: staticImageAccepter.acceptableImages[image.id].originalStatus
            }));

            const images = imageIdsToCommit.map(id => ({id, status: COMMITED})).concat(commitedImageOriginalStatuses);

            updateImagesStatus({tree, view, app, images, diff: diff.tree});

            return applyStateUpdate(state, diff);
        }
    }

    return produce(state, (draft) => {
        switch (action.type) {
            case actionNames.TEST_BEGIN: {
                [].concat(action.payload).forEach(({result, suites}) => {
                    addResult(draft.tree, result);
                    setBrowsersLastRetry(draft.tree, result.parentId);
                    updateSuitesStatus(draft.tree, suites);
                });

                break;
            }

            case actionNames.TEST_RESULT:
            case actionNames.COMMIT_ACCEPTED_IMAGES_TO_TREE: {
                addNodesToTree(draft, action.payload);

                break;
            }

            case actionNames.COMMIT_REVERTED_IMAGES_TO_TREE: {
                const {tree, view, app} = draft;
                const {updatedImages = [], removedResults = []} = action.payload;

                const affectedResults = new Set(updatedImages.map(image => image.parentId));
                const suiteIds = [...affectedResults, ...removedResults].map(resultId => {
                    const result = tree.results.byId[resultId];
                    return tree.browsers.byId[result.parentId].parentId;
                });

                for (const updatedImage of updatedImages) {
                    tree.images.byId[updatedImage.id] = updatedImage;
                    tree.images.stateById[updatedImage.id].shouldBeOpened = true;
                }

                for (const resultId of affectedResults) {
                    const result = tree.results.byId[resultId];
                    const imagesInfo = result.imageIds.map(id => tree.images.byId[id]);
                    result.status = determineStatus({status: result.status, error: result.error, imagesInfo});
                    if (imagesInfo.some(isAcceptedByML)) {
                        result.metaInfo.acceptedByML = true;
                    }
                }

                for (const removedResultId of removedResults) {
                    removeResult(tree, removedResultId);
                }

                updateParentSuitesStatus(tree, suiteIds, app.filteredBrowsers);

                calcBrowsersShowness({tree, view, app});
                calcSuitesShowness({tree});

                break;
            }

            case actionNames.TOGGLE_BROWSER_CHECKBOX: {
                const {suiteBrowserId, checkStatus} = action.payload;
                const parentId = getBrowserParentId(draft.tree, suiteBrowserId);

                changeBrowserState(draft.tree, suiteBrowserId, {checkStatus});

                updateParentsChecked(draft.tree, parentId);

                break;
            }

            case actionNames.TOGGLE_SUITE_CHECKBOX: {
                const {suiteId, checkStatus} = action.payload;
                const parentId = draft.tree.suites.byId[suiteId].parentId;
                const toggledSuiteIds = [suiteId];

                changeSuiteState(draft.tree, suiteId, {checkStatus});

                while (toggledSuiteIds.length) {
                    const suiteCurrId = toggledSuiteIds.pop();
                    const suiteChildIds = draft.tree.suites.byId[suiteCurrId].suiteIds || [];
                    const suiteBrowserIds = draft.tree.suites.byId[suiteCurrId].browserIds || [];

                    suiteChildIds.forEach(suiteChildId => {
                        const isSuiteShown = draft.tree.suites.stateById[suiteChildId].shouldBeShown;
                        const newCheckStatus = Number(isSuiteShown && checkStatus);
                        changeSuiteState(draft.tree, suiteChildId, {checkStatus: newCheckStatus});
                    });
                    suiteBrowserIds.forEach(suiteBrowserId => {
                        const isBrowserShown = draft.tree.browsers.stateById[suiteBrowserId].shouldBeShown;
                        const newCheckStatus = Number(isBrowserShown && checkStatus);
                        changeBrowserState(draft.tree, suiteBrowserId, {checkStatus: newCheckStatus});
                    });

                    toggledSuiteIds.push(...suiteChildIds);
                }

                updateParentsChecked(draft.tree, parentId);

                break;
            }

            case actionNames.TOGGLE_GROUP_CHECKBOX: {
                const {browserIds, checkStatus} = action.payload;
                const parentIds = browserIds.map(browserId => getBrowserParentId(draft.tree, browserId));

                browserIds.forEach(browserId => {
                    changeBrowserState(draft.tree, browserId, {checkStatus});
                });

                updateParentsChecked(draft.tree, parentIds);

                break;
            }
        }
    });
});

function initNodesStates(state) {
    const {tree, view, app} = state;

    initBrowsersState(tree, view, app);
    initSuitesState(tree, view);
    initImagesState(tree, view.expand);
    initResultsState(tree);
}

function applyTreePatch(tree, patch) {
    patch.suites.removedIds.forEach((suiteId) => {
        const suite = tree.suites.byId[suiteId];
        if (suite) {
            delete tree.suites.byHash[suite.hash];
        }
    });

    ['suites', 'browsers', 'results', 'images'].forEach((collectionName) => {
        const collection = tree[collectionName];
        const collectionPatch = patch[collectionName];
        const removedIds = new Set(collectionPatch.removedIds);

        collectionPatch.removedIds.forEach((id) => {
            delete collection.byId[id];
            delete collection.stateById[id];
        });
        Object.assign(collection.byId, collectionPatch.byId);
        if (collectionPatch.removedIds.length || collectionPatch.addedIds.length) {
            collection.allIds = collection.allIds.filter(id => !removedIds.has(id)).concat(collectionPatch.addedIds);
        }
    });

    Object.values(patch.suites.byId).forEach((suite) => {
        tree.suites.byHash[suite.hash] = suite;
    });
    if (!isEqual(tree.suites.allRootIds, patch.suites.allRootIds)) {
        tree.suites.allRootIds = patch.suites.allRootIds;
    }
}

function addNodesToTree(state, payload) {
    const {tree, view, app} = state;

    [].concat(payload).forEach(({result, images, suites}) => {
        resolveUpdatedStatuses([result], tree.images.byId, suites);

        addResult(tree, result);
        setBrowsersLastRetry(tree, result.parentId);
        addImages(tree, images, view.expand);
        updateSuitesStatus(tree, suites);

        const browserId = result.parentId;
        const youngestSuiteId = tree.browsers.byId[browserId].parentId;
        const suiteIds = view.expand === EXPAND_RETRIES ? [youngestSuiteId] : suites.map(({id}) => id);
        const imageIds = images.map(({id}) => id);

        calcSuitesOpenness({tree, expand: view.expand, suiteIds});
        calcBrowsersOpenness({tree, expand: view.expand, browserIds: [browserId]});
        calcImagesOpenness({tree, expand: view.expand, imageIds});

        if (app.viewMode === ViewMode.FAILED) {
            calcBrowsersShowness({tree, view, app, browserIds: [browserId]});
            calcSuitesShowness({tree, suiteIds: [youngestSuiteId]});
        }
    });

    tree.suites.failedRootIds = getFailedRootSuiteIds(tree.suites);
}

function changeAllNodesState(tree, state, diff = tree) {
    changeAllSuitesState(tree, state, diff);
    changeAllBrowsersState(tree, state, diff);
    changeAllImagesState(tree, state, diff);
}

function changeVisibleNodesCheckStatus(tree, state, diff = tree) {
    const affectedParentIds = new Set();

    tree.browsers.allIds.forEach((browserId) => {
        if (tree.browsers.stateById[browserId].shouldBeShown) {
            changeBrowserState(tree, browserId, state, diff);
            const parentId = tree.browsers.byId[browserId].parentId;
            if (parentId) {
                affectedParentIds.add(parentId);
            }
        }
    });

    tree.suites.allIds.forEach((suiteId) => {
        if (tree.suites.stateById[suiteId].shouldBeShown) {
            changeSuiteState(tree, suiteId, state, diff);
            const parentId = tree.suites.byId[suiteId].parentId;
            if (parentId) {
                affectedParentIds.add(parentId);
            }
        }
    });

    updateParentsChecked(tree, Array.from(affectedParentIds), diff);

    changeAllImagesState(tree, state, diff);
}
