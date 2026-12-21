import _ from 'lodash';
import {StaticReportBuilder, StaticReportBuilderOptions} from './static';
import {GuiTestsTreeBuilder, GuiTestsTreeBuilderState, TestBranch, TestEqualDiffsData, TestRefUpdateData} from '../tests-tree-builder/gui';
import {UPDATED, DEFAULT_TITLE_DELIMITER, IDLE, SKIPPED, SUCCESS, UNKNOWN_ATTEMPT} from '../constants';
import {ConfigForStaticFile, getConfigForStaticFile} from '../server-utils';
import {ReporterTestResult} from '../adapters/test-result';
import {Tree} from '../tests-tree-builder/base';
import {ImageInfoFull, ReporterConfig, TreeImage} from '../types';
import {determineStatus, isUpdatedStatus} from '../common-utils';
import {HtmlReporterValues} from '../plugin-api';
import {StaticTestsTreeBuilder} from '../tests-tree-builder/static';
import {copyAndUpdate} from '../adapters/test-result/utils';
import type {TestHistorySpec} from '../sqlite-client';
import type {TestAttemptManagerSnapshot} from '../test-attempt-manager';
import type {TreePatchScope} from '../tests-tree-builder/tree-patch';
import type {TestAdapter} from '../adapters/test';

interface UndoAcceptImageResult {
    updatedImage: TreeImage | undefined;
    removedResult: ReporterTestResult | undefined;
    previousExpectedPath: string | null;
    shouldRemoveReference: boolean;
    shouldRevertReference: boolean;
    acceptedResult: ReporterTestResult;
}

export interface GuiReportBuilderTestsState {
    treeState: GuiTestsTreeBuilderState;
    attempts?: TestAttemptManagerSnapshot;
}

export interface GuiReportBuilderResult {
    tree: Tree;
    config: ConfigForStaticFile & {customGui: ReporterConfig['customGui']};
    timestamp: number;
    apiValues?: HtmlReporterValues;
    date: string;
}

export class GuiReportBuilder extends StaticReportBuilder {
    private _testsTree: GuiTestsTreeBuilder;
    private _apiValues?: HtmlReporterValues;

    constructor(options: StaticReportBuilderOptions) {
        super(options);

        this._testsTree = GuiTestsTreeBuilder.create({baseHost: this._reporterConfig.baseHost});
    }

    setApiValues(values: HtmlReporterValues): this {
        this._apiValues = values;
        return this;
    }

    reuseTestsTree(tree: Tree, options?: {replaceCurrentResults?: boolean}): void {
        this._testsTree.reuseTestsTree(tree, options);

        if (options?.replaceCurrentResults) {
            for (const browserId of tree.browsers.allIds) {
                const browser = this._testsTree.tree.browsers.byId[browserId];

                if (!browser) {
                    continue;
                }

                const suitePath = this._testsTree.tree.suites.byId[browser.parentId].suitePath;
                const statuses = browser.resultIds
                    .filter(Boolean)
                    .map(resultId => this._testsTree.tree.results.byId[resultId].status);

                this._testAttemptManager.replaceAttempts({
                    fullName: suitePath.join(DEFAULT_TITLE_DELIMITER),
                    browserId: browser.name
                }, statuses);
            }

            return;
        }

        // Fill test attempt manager with data from db
        for (const [, testResult] of Object.entries(tree.results.byId)) {
            this._testAttemptManager.registerAttempt({
                fullName: testResult.suitePath.join(DEFAULT_TITLE_DELIMITER),
                browserId: testResult.name
            }, testResult.status, testResult.attempt);
        }
    }

    getResult(): GuiReportBuilderResult {
        const {customGui} = this._reporterConfig;
        const config = {...getConfigForStaticFile(this._reporterConfig), customGui};

        this._testsTree.sortTree();
        const timestamp = Date.now();

        return {
            tree: this._testsTree.tree,
            config,
            apiValues: this._apiValues,
            timestamp,
            // TODO: remove in next major (should use timestamp instead)
            date: new Date(timestamp).toString()
        };
    }

    resetTree(): void {
        this._testsTree = GuiTestsTreeBuilder.create({baseHost: this._reporterConfig.baseHost});
        this.resetAttemps();
    }

    get testsTree(): Tree {
        return this._testsTree.tree;
    }

    snapshotTestsState(scope?: TreePatchScope, files?: Iterable<string>, tests?: Iterable<{fullName: string; browserId: string}>): GuiReportBuilderTestsState {
        return {
            treeState: this._testsTree.snapshotState(scope, files),
            attempts: tests && this._testAttemptManager.snapshot(tests)
        };
    }

    restoreTestsState({treeState, attempts}: GuiReportBuilderTestsState): void {
        this._testsTree.restoreState(treeState);

        if (attempts) {
            this._testAttemptManager.restore(attempts);

            return;
        }

        this.resetAttemps();

        Object.values(treeState.tree.results.byId).forEach(result => {
            this._testAttemptManager.registerAttempt({
                fullName: result.suitePath.join(DEFAULT_TITLE_DELIMITER),
                browserId: result.name
            }, result.status, result.attempt);
        });
    }

    removeTestsByFiles(files: string[]): void {
        this._testsTree.removeTestsByFiles(files);
    }

    sortTestsTreeBranches(suiteIds: Iterable<string>): void {
        this._testsTree.sortBranches(suiteIds);
    }

    restoreTestHistory(tests: TestHistorySpec[]): boolean {
        const rows = this._dbClient.getSuitesByTests(tests);

        if (!rows.length) {
            return false;
        }

        const testsTreeBuilder = StaticTestsTreeBuilder.create({baseHost: this._reporterConfig.baseHost});
        const {tree} = testsTreeBuilder.build(rows);

        this.reuseTestsTree(tree, {replaceCurrentResults: true});

        return true;
    }

    buildTreeFromCurrentDb(): Tree {
        const testsTreeBuilder = StaticTestsTreeBuilder.create({baseHost: this._reporterConfig.baseHost});
        const {tree} = testsTreeBuilder.build(this._dbClient.getAllSuites());

        return tree;
    }

    async resolveSkippedTests(tests: TestAdapter[]): Promise<void> {
        const db = this._dbClient.getRawConnection();
        db.run('SAVEPOINT resolve_skipped_tests');

        try {
            for (const test of tests) {
                this._resolveSkippedTest(test);
            }
            db.run('RELEASE SAVEPOINT resolve_skipped_tests');
        } catch (error) {
            db.run('ROLLBACK TO SAVEPOINT resolve_skipped_tests');
            db.run('RELEASE SAVEPOINT resolve_skipped_tests');

            throw error;
        }
    }

    private _resolveSkippedTest(test: TestAdapter): void {
        const browserId = test.titlePath.concat(test.browserId).join(DEFAULT_TITLE_DELIMITER);
        const browser = this._testsTree.tree.browsers.byId[browserId];

        if (!browser) {
            return;
        }

        const results = browser.resultIds.filter(Boolean).map(id => this._testsTree.tree.results.byId[id]);
        this._testAttemptManager.replaceAttempts(test, results.map(result => result.status));

        let lastResult = results.pop();

        while (lastResult?.status === SKIPPED) {
            // A muted execution keeps its original attempt even if the test is now declared pending.
            if (lastResult.duration > 0 || lastResult.error) {
                return;
            }
            if (test.pending) {
                break;
            }

            this._testsTree.removeTestResult(lastResult.id);
            this._testAttemptManager.removeAttempt(test);
            this._dbClient.deleteLastTestResult({
                suitePath: test.titlePath,
                browserId: test.browserId,
                status: SKIPPED,
                timestamp: lastResult.timestamp
            });
            lastResult = results.pop();
        }

        if (!test.pending && lastResult) {
            return;
        }

        // Синтетические статусы не требуют сохранения изображений.
        // Все изменения SQLite выполняются синхронно внутри SAVEPOINT.
        const formattedResult = this.provideAttempt(test.createTestResult({
            status: test.pending ? SKIPPED : IDLE,
            attempt: lastResult?.status === SKIPPED ? lastResult.attempt : UNKNOWN_ATTEMPT,
            duration: 0
        }));

        this._writeTestResult(formattedResult);
        this._testsTree.addTestResult(formattedResult);
    }

    getTestBranch(id: string): TestBranch {
        return this._testsTree.getTestBranch(id);
    }

    getTestsDataToUpdateRefs(imageIds: string[]): TestRefUpdateData[] {
        return this._testsTree.getTestsDataToUpdateRefs(imageIds);
    }

    getImageDataToFindEqualDiffs(imageIds: string[]): TestEqualDiffsData[] {
        return this._testsTree.getImageDataToFindEqualDiffs(imageIds);
    }

    undoAcceptImage(testResultWithoutAttempt: ReporterTestResult, stateName: string): UndoAcceptImageResult | null {
        const attempt = this._testAttemptManager.getCurrentAttempt(testResultWithoutAttempt);
        const testResult = copyAndUpdate(testResultWithoutAttempt, {attempt});

        const resultId = testResult.id;
        const suitePath = testResult.testPath;
        const browserName = testResult.browserId;
        const resultData = this._testsTree.getResultDataToUnacceptImage(resultId, stateName);

        if (!resultData || !isUpdatedStatus(resultData.status)) {
            return null;
        }

        const {
            imageId,
            resultStatus,
            timestamp,
            previousImage,
            shouldRemoveResult
        } = resultData;

        const previousExpectedPath = _.get(previousImage, 'expectedImg.path', null);
        const previousImageRefImgSize = _.get(previousImage, 'refImg.size', null);
        const shouldRemoveReference = _.isNull(previousImageRefImgSize);
        const shouldRevertReference = !shouldRemoveReference;

        let updatedImage: TreeImage | undefined, removedResult: ReporterTestResult | undefined;

        const dbResult = {suitePath, browserId: browserName, status: resultStatus, timestamp};

        if (shouldRemoveResult) {
            this._dbClient.deleteLastTestResult(dbResult);
            this._testsTree.removeTestResult(resultId);
            this._testAttemptManager.removeAttempt(testResult);

            removedResult = testResult;
        } else {
            updatedImage = this._testsTree.updateImageInfo(imageId, previousImage);
            const {result, images} = this._testsTree.getTestBranch(resultId);
            this._dbClient.updateLastTestResult(dbResult, {
                status: result.status,
                metaInfo: result.metaInfo,
                imagesInfo: toImagesInfo(images)
            });
        }

        return {updatedImage, removedResult, previousExpectedPath, shouldRemoveReference, shouldRevertReference, acceptedResult: testResult};
    }

    override async addTestResult(original: ReporterTestResult): Promise<ReporterTestResult> {
        let result: ReporterTestResult;
        if (original.status === UPDATED) {
            // The reference files have already been saved. Persist the same complete attempt we display.
            result = this._mergeReferenceUpdate(this.provideAttempt(original));
            this._writeTestResult(result);
        } else {
            result = await super.addTestResult(original);
        }

        this._testsTree.addTestResult(result);

        return result;
    }

    private _mergeReferenceUpdate(update: ReporterTestResult): ReporterTestResult {
        const previousId = copyAndUpdate(update, {attempt: update.attempt - 1}).id;
        const {result, images} = this._testsTree.getTestBranch(previousId);
        const imagesInfo = toImagesInfo(images);

        for (const image of update.imagesInfo) {
            if (!('stateName' in image)) {
                continue;
            }

            const index = images.findIndex(previous => previous.stateName === image.stateName);
            imagesInfo[index === -1 ? imagesInfo.length : index] = image;
        }

        const status = determineStatus({status: result.status, error: result.error, imagesInfo});

        return copyAndUpdate(update, {imagesInfo, status: status === SUCCESS ? UPDATED : status});
    }
}

function toImagesInfo(images: TreeImage[]): ImageInfoFull[] {
    return images.map(image => _.omit(image, ['id', 'parentId']) as ImageInfoFull);
}
