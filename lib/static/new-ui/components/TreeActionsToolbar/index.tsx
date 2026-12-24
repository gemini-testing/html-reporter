import {DropdownMenu, Hotkey, Icon, Popover} from '@gravity-ui/uikit';
import classNames from 'classnames';
import {
    ArrowsRotateRight,
    ArrowUturnCcwLeft,
    Check,
    ChevronsCollapseVertical,
    ChevronsExpandVertical,
    CircleInfo,
    EllipsisVertical,
    GearPlay,
    Play,
    Stop,
    Square,
    SquareCheck,
    SquareDashed,
    SquareMinus
} from '@gravity-ui/icons';
import React, {ReactNode, useCallback, useMemo} from 'react';
import {useDispatch, useSelector} from 'react-redux';

import styles from './index.module.css';
import {
    deselectAll,
    selectAll,
    setAllTreeNodesState,
    setTreeViewMode,
    staticAccepterStageScreenshot,
    staticAccepterUnstageScreenshot,
    thunkRefreshGuiReport,
    thunkRunTests,
    thunkStopTests
} from '@/static/modules/actions';
import {TreeViewMode} from '@/static/new-ui/types/store';
import type {TreeImage} from '@/types';
import {CHECKED, INDETERMINATE} from '@/constants/checked-statuses';
import {IconButton} from '@/static/new-ui/components/IconButton';
import {DiffModeSelector} from '@/static/new-ui/components/DiffModeSelector';

import {
    getCheckedTests,
    getMlMatchImageIds,
    getSelectedImages,
    getVisibleBrowserIds,
    getVisibleImages
} from '@/static/modules/selectors/tree';
import {
    getAreCheckboxesNeeded,
    getIsGui,
    getIsInitialized,
    getIsStaticImageAccepterEnabled
} from '@/static/new-ui/store/selectors';
import {isAcceptable, isScreenRevertable} from '@/static/modules/utils';
import {EditScreensFeature, Page, RunTestsFeature} from '@/constants';
import {getSuitesTreeViewData} from '@/static/new-ui/features/suites/components/SuitesPage/selectors';
import {GroupBySelect} from '@/static/new-ui/features/suites/components/GroupBySelect';
import {SortBySelect} from '@/static/new-ui/features/suites/components/SortBySelect';
import {thunkAcceptImages, thunkRevertImages} from '@/static/modules/actions/screenshots';
import {useAnalytics} from '@/static/new-ui/hooks/useAnalytics';
import {useHotkey} from '@/static/new-ui/hooks/useHotkey';
import ExtensionPoint, {getExtensionPointComponents} from '../../../components/extension-point';
import {ExtensionPointName} from '../../constants/plugins';
import * as plugins from '../../../modules/plugins';
import {useIsRunning} from '@/static/new-ui/hooks/useIsRunning';
import {useRunOptionsString} from '@/static/new-ui/hooks/useRunOptionsString';

interface TreeActionsToolbarProps {
    onHighlightCurrentTest?: () => void;
    className?: string;
}

const ANALYTICS_PREFIX = 'Tree actions toolbar:';

export function TreeActionsToolbar({onHighlightCurrentTest, className}: TreeActionsToolbarProps): ReactNode {
    const dispatch = useDispatch();
    const analytics = useAnalytics();

    const rootSuiteIds = useSelector(state => state.tree.suites.allRootIds);
    const suitesStateById = useSelector(state => state.tree.suites.stateById);
    const browsersStateById = useSelector(state => state.tree.browsers.stateById);
    const browsersById = useSelector(state => state.tree.browsers.byId);
    const selectedTests = useSelector(getCheckedTests);
    const visibleBrowserIds: string[] = useSelector(getVisibleBrowserIds);
    const isInitialized = useSelector(getIsInitialized);
    const isGuiInitializing = useSelector(state => state.app.isGuiInitializing);
    const isRefreshTestsLoading = useSelector((state) => state.app.isRefreshTestsLoading);
    const runOptionsString = useRunOptionsString();

    const isRunTestsAvailable = useSelector(state => state.app.availableFeatures)
        .find(feature => feature.name === RunTestsFeature.name);
    const isRunning = useIsRunning();

    const isEditScreensAvailable = useSelector(state => state.app.availableFeatures)
        .find(feature => feature.name === EditScreensFeature.name);

    const isSelectedAll = useMemo(() => {
        const visibleRootSuiteIds = rootSuiteIds.filter(suiteId => suitesStateById[suiteId].shouldBeShown);
        return visibleRootSuiteIds.length > 0 && visibleRootSuiteIds.every(suiteId => suitesStateById[suiteId].checkStatus === CHECKED);
    }, [suitesStateById, rootSuiteIds]);

    const isExpand = useSelector((state) => (
        Object.values(state.ui[Page.suitesPage].expandedTreeNodesById).some((value) => !value)
    ));

    const isSelectedAtLeastOne = useMemo(() => {
        return rootSuiteIds.some(suiteId => {
            const isShown = suitesStateById[suiteId].shouldBeShown;
            const isChecked = suitesStateById[suiteId].checkStatus === CHECKED || suitesStateById[suiteId].checkStatus === INDETERMINATE;

            return isShown && isChecked;
        });
    }, [suitesStateById, rootSuiteIds]);

    const isIndeterminate = isSelectedAtLeastOne && !isSelectedAll;

    const isStaticImageAccepterEnabled = useSelector(getIsStaticImageAccepterEnabled);
    const isGuiMode = useSelector(getIsGui);
    const areCheckboxesNeeded = useSelector(getAreCheckboxesNeeded);
    const visibleImages: TreeImage[] = useSelector(getVisibleImages);
    const mlMatchImageIds: string[] = useSelector(getMlMatchImageIds);
    const isProcessing = useSelector(state => state.processing);
    const selectedImages: TreeImage[] = useSelector(getSelectedImages);
    const activeImages = isSelectedAtLeastOne ? selectedImages : visibleImages;

    const treeViewMode = useSelector(state => state.ui.suitesPage.treeViewMode);
    const currentTreeNodeId = useSelector(state => state.app.suitesPage.currentTreeNodeId);
    const {visibleTreeNodeIds} = useSelector(getSuitesTreeViewData);
    const isFocusAvailable = isInitialized && currentTreeNodeId && visibleTreeNodeIds.includes(currentTreeNodeId);

    const isAtLeastOneAcceptable = activeImages.some(image => isAcceptable(image));
    const isAtLeastOneRevertable = activeImages.some(image => isScreenRevertable({image, gui: isGuiMode, isLastResult: true, isStaticImageAccepterEnabled}));
    const isUndoButtonVisible = isAtLeastOneRevertable && !isAtLeastOneAcceptable;

    const selectedTestsCount = useMemo(() => {
        const browserStates = Object.values(browsersStateById);

        return browserStates.reduce((acc, state) => acc + Number(state.checkStatus === CHECKED), 0);
    }, [browsersStateById]);

    const handleToggleAll = (): void => {
        if (isSelectedAtLeastOne) {
            dispatch(deselectAll());
        } else {
            dispatch(selectAll());
        }
    };

    const handleExpandAll = (): void => {
        dispatch(setAllTreeNodesState({isExpanded: true}));
    };

    const handleCollapseAll = (): void => {
        dispatch(setAllTreeNodesState({isExpanded: false}));
    };

    const selectedOrVisible = isSelectedAtLeastOne ? 'selected' : 'visible';
    const areActionsDisabled = isRunning || !isInitialized;
    const canRunTests = !areActionsDisabled && (isSelectedAtLeastOne ? selectedTests.length > 0 : visibleBrowserIds.length > 0);

    const handleRun = useCallback((): void => {
        analytics?.trackFeatureUsage({featureName: `${ANALYTICS_PREFIX} run tests`});
        if (isSelectedAtLeastOne) {
            dispatch(thunkRunTests({tests: selectedTests}));
        } else {
            const visibleTests = visibleBrowserIds.map(browserId => ({
                testName: browsersById[browserId].parentId,
                browserName: browsersById[browserId].name
            }));
            dispatch(thunkRunTests({tests: visibleTests}));
        }
    }, [analytics, isSelectedAtLeastOne, selectedTests, visibleBrowserIds, browsersById, dispatch]);

    const handleStop = useCallback((): void => {
        dispatch(thunkStopTests());
    }, [thunkStopTests, dispatch]);

    const handleUndo = (): void => {
        const acceptableImageIds = activeImages
            .filter(image => isScreenRevertable({image, gui: isGuiMode, isLastResult: true, isStaticImageAccepterEnabled}))
            .map(image => image.id);
        analytics?.trackFeatureUsage({featureName: `${ANALYTICS_PREFIX} revert screenshots`});

        if (isStaticImageAccepterEnabled) {
            dispatch(staticAccepterUnstageScreenshot(acceptableImageIds));
        } else {
            dispatch(thunkRevertImages({imageIds: acceptableImageIds}));
        }
    };

    const acceptImages = useCallback((imageIds: string[]): void => {
        analytics?.trackScreenshotsAccept({acceptedImagesCount: imageIds.length});
        if (isStaticImageAccepterEnabled) {
            dispatch(staticAccepterStageScreenshot(imageIds));
        } else {
            dispatch(thunkAcceptImages({imageIds}));
        }
    }, [analytics, isStaticImageAccepterEnabled, dispatch]);

    const handleAccept = useCallback((): void => {
        analytics?.trackFeatureUsage({featureName: `${ANALYTICS_PREFIX} accept screenshots`});
        acceptImages(activeImages.filter(image => isAcceptable(image)).map(image => image.id));
    }, [activeImages, analytics, acceptImages]);

    const handleToggleTreeView = (): void => {
        const newTreeViewMode = treeViewMode === TreeViewMode.Tree ? TreeViewMode.List : TreeViewMode.Tree;
        analytics?.trackFeatureUsage({featureName: `${ANALYTICS_PREFIX} change tree view mode`, treeViewMode: newTreeViewMode});
        dispatch(setTreeViewMode({treeViewMode: newTreeViewMode}));
    };

    useHotkey('shift+r', handleRun, {enabled: Boolean(isRunTestsAvailable) && canRunTests});
    useHotkey('shift+s', handleStop, {enabled: Boolean(isRunTestsAvailable) && isRunning && isInitialized});
    useHotkey('shift+a', handleAccept, {enabled: Boolean(isEditScreensAvailable) && !areActionsDisabled && isAtLeastOneAcceptable && !isUndoButtonVisible});

    const loadedPluginConfigs = plugins.getLoadedConfigs();
    const pluginComponents = getExtensionPointComponents(loadedPluginConfigs, ExtensionPointName.RunTestOptions);
    const hasRunTestOptions = pluginComponents.length > 0;

    const handleRefresh = useCallback(() => {
        dispatch(thunkRefreshGuiReport());
    }, [dispatch]);

    const getViewButtons = (): ReactNode => (
        <>
            {/*On the first run, the extensions need to run to set the run options.*/}
            <div style={{display: 'none'}}>
                <ExtensionPoint name={ExtensionPointName.RunTestOptions}></ExtensionPoint>
            </div>
            {isRunTestsAvailable && (
                <IconButton
                    className={styles.iconButton}
                    icon={<Icon className={classNames({[styles.isRefreshTestsLoading]: isRefreshTestsLoading})} data={ArrowsRotateRight} height={14}/>}
                    tooltip="Refresh tests tree"
                    view="flat"
                    text="Refresh"
                    onClick={handleRefresh}
                    disabled={areActionsDisabled || isGuiInitializing || isRefreshTestsLoading}
                />
            )}
            {isRunTestsAvailable && (
                isRunning ? (
                    <IconButton
                        className={styles.iconButton}
                        icon={<Icon data={Stop} height={14}/>}
                        tooltip={<>Stop all ⋅ <Hotkey value="shift+s" view="light" /></>}
                        text="Stop"
                        view={'flat'}
                        onClick={handleStop}
                        disabled={!isInitialized}
                    />
                ) : (
                    <IconButton
                        className={styles.iconButton}
                        icon={<Icon data={Play} height={14}/>}
                        tooltip={<>Run {selectedOrVisible} ⋅ <Hotkey value="shift+r" view="light" /></>}
                        text="Run"
                        view={'flat'}
                        onClick={handleRun}
                        disabled={!canRunTests}
                    />
                )
            )}
            {isRunTestsAvailable && hasRunTestOptions && <Popover
                content={<div className={styles.runOptionsContainer}><ExtensionPoint name={ExtensionPointName.RunTestOptions}></ExtensionPoint></div>}
                trigger='click'
            >
                <IconButton
                    className={styles.iconButton}
                    selected={runOptionsString.length > 0}
                    view='flat'
                    disabled={isRunning || !isInitialized}
                    icon={<Icon data={GearPlay} height={14}/>}
                    text={(runOptionsString.length > 0) ? runOptionsString : 'Options'}
                    tooltip='View run options'
                    qa="tree-run-test-options"
                />
            </Popover>}
            {isEditScreensAvailable && (
                isUndoButtonVisible ?
                    <IconButton className={styles.iconButton} icon={<Icon data={ArrowUturnCcwLeft} />} text="Undo" tooltip={`Undo accepting ${selectedOrVisible} screenshots`} view={'flat'} onClick={handleUndo} disabled={areActionsDisabled}></IconButton> :
                    <IconButton className={styles.iconButton} icon={<Icon data={Check} />} text="Accept" tooltip={<>Accept {selectedOrVisible} screenshots ⋅ <Hotkey value="shift+a" view="light" /></>} view={'flat'} onClick={handleAccept} disabled={areActionsDisabled || !isAtLeastOneAcceptable}></IconButton>
            )}
            {(isRunTestsAvailable || isEditScreensAvailable) && <div className={styles.buttonsDivider}></div>}
            <IconButton className={styles.iconButton} icon={<Icon data={SquareDashed} height={14}/>} tooltip={'Focus on active test'} text={'Focus'} view={'flat'} onClick={onHighlightCurrentTest} disabled={!isFocusAvailable}/>
            {isExpand ? (
                <IconButton className={styles.iconButton} icon={<Icon data={ChevronsExpandVertical} height={14}/>} tooltip={'Expand all'} text={'Expand'} view={'flat'} onClick={handleExpandAll} disabled={!isInitialized}/>
            ) : (
                <IconButton className={styles.iconButton} icon={<Icon data={ChevronsCollapseVertical} height={14}/>} tooltip={'Collapse all'} text={'Collapse'} view={'flat'} onClick={handleCollapseAll} disabled={!isInitialized}/>
            )}
            <DropdownMenu
                icon={<Icon data={EllipsisVertical} height={16}/>}
                popupProps={{className: styles.actionsPopup}}
                defaultSwitcherProps={{view: 'flat', 'aria-label': 'More tree actions', title: 'More tree actions', qa: 'tree-more-actions'}}
                items={[
                    {
                        text: `Accept all ML-suppressed diffs (${mlMatchImageIds.length})`,
                        action: () => acceptImages(mlMatchImageIds),
                        hidden: !isEditScreensAvailable,
                        disabled: areActionsDisabled || isProcessing || isRefreshTestsLoading || !mlMatchImageIds.length
                    },
                    {
                        text: treeViewMode === TreeViewMode.Tree ? 'Switch to list view' : 'Switch to tree view',
                        action: handleToggleTreeView,
                        disabled: !isInitialized
                    }
                ]}
            />
            {areCheckboxesNeeded && <IconButton
                icon={<Icon data={isIndeterminate ? SquareMinus : (isSelectedAll ? SquareCheck : Square)}/>}
                tooltip={isSelectedAtLeastOne ? 'Deselect all' : 'Select all'}
                view={'flat'}
                onClick={handleToggleAll}
                disabled={!isInitialized}
                className={styles.selectAllButton}
                qa="select-all-button"
            />}
        </>
    );

    return <div className={classNames(styles.container, className)}>
        {/* This one is needed for paddings to work correctly for absolutely positioned selectedContainer */}
        <div className={styles.innerContainer}>
            <GroupBySelect />
            <SortBySelect />
            <DiffModeSelector className={styles.diffModeSelector} onlySelect/>
            <div className={styles.buttonsContainer}>
                {getViewButtons()}
            </div>

            <div
                className={classNames(styles.selectedContainer, {[styles['selected-container--visible']]: isSelectedAtLeastOne})}>
                <div className={styles.selectedTitle}>
                    <Icon data={CircleInfo}/>
                    <span data-qa="selected-tests-count">{selectedTestsCount} {selectedTestsCount > 1 ? 'tests' : 'test'} selected</span>
                </div>

                <div className={styles.buttonsContainer}>
                    {getViewButtons()}
                </div>
            </div>
        </div>
    </div>;
}
