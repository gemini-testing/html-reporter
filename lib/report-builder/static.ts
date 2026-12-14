import path from 'path';
import {GeneralEventEmitter} from 'eventemitter2';
import fs from 'fs-extra';
import PQueue from 'p-queue';

import {
    IDLE,
    RUNNING,
    SKIPPED,
    LOCAL_DATABASE_NAME,
    PluginEvents, UNKNOWN_ATTEMPT, UPDATED, TestStatus
} from '../constants';
import type {DbTestResult, SqliteClient} from '../sqlite-client';
import {ReporterTestResult} from '../adapters/test-result';
import {saveErrorDetails, saveStaticFilesToReportDir, writeDatabaseUrlsFile} from '../server-utils';
import {AttachmentType, Badge, ReporterConfig, TestStepCompressed, TestStepKey} from '../types';
import {maskSecret} from '../secret-config-filter';
import {HtmlReporter} from '../plugin-api';
import {getTestFromDb} from '../db-utils/server';
import {TestAttemptManager} from '../test-attempt-manager';
import {copyAndUpdate} from '../adapters/test-result/utils';
import {RegisterWorkers} from '../workers/create-workers';
import {ImagesInfoSaver} from '../images-info-saver';

const ignoredStatuses = [RUNNING, IDLE];

const maskHistory = (history: TestStepCompressed[], filter: ReporterConfig['secretConfigFilter']): TestStepCompressed[] =>
    history.map(step => ({
        ...step,
        [TestStepKey.Name]: maskSecret(step[TestStepKey.Name], '/history/name', filter),
        [TestStepKey.Args]: step[TestStepKey.Args].map(arg => maskSecret(arg, '/history/args', filter)),
        ...(step[TestStepKey.Children] && {[TestStepKey.Children]: maskHistory(step[TestStepKey.Children], filter)})
    }));

export interface StaticReportBuilderOptions {
    htmlReporter: HtmlReporter,
    reporterConfig: ReporterConfig,
    dbClient: SqliteClient;
    imagesInfoSaver: ImagesInfoSaver;
}

export class StaticReportBuilder {
    protected _htmlReporter: HtmlReporter;
    protected _reporterConfig: ReporterConfig;
    protected _dbClient: SqliteClient;
    protected _imagesInfoSaver: ImagesInfoSaver;
    protected _testAttemptManager: TestAttemptManager;
    private _workers?: RegisterWorkers<['saveDiffTo']>;

    static create<T extends StaticReportBuilder>(
        this: new (options: StaticReportBuilderOptions) => T,
        options: StaticReportBuilderOptions
    ): T {
        return new this(options);
    }

    constructor({htmlReporter, reporterConfig, dbClient, imagesInfoSaver}: StaticReportBuilderOptions) {
        this._htmlReporter = htmlReporter;
        this._reporterConfig = reporterConfig;

        this._dbClient = dbClient;

        this._testAttemptManager = new TestAttemptManager();

        this._imagesInfoSaver = imagesInfoSaver;

        this._htmlReporter.on(PluginEvents.IMAGES_SAVER_UPDATED, (newImagesSaver) => {
            this._imagesInfoSaver.setImageFileSaver(newImagesSaver);
        });

        this._htmlReporter.listenTo(this._imagesInfoSaver as unknown as GeneralEventEmitter, [PluginEvents.TEST_SCREENSHOTS_SAVED]);
    }

    resetAttemps(): void {
        this._testAttemptManager = new TestAttemptManager();
    }

    async saveStaticFiles(): Promise<void> {
        const destPath = this._reporterConfig.path;

        await fs.ensureDir(destPath);
        await Promise.all([
            saveStaticFilesToReportDir(this._htmlReporter, this._reporterConfig, destPath),
            writeDatabaseUrlsFile(destPath, [LOCAL_DATABASE_NAME])
        ]);
    }

    registerWorkers(workers: RegisterWorkers<['saveDiffTo']>): void {
        this._workers = workers;
    }

    registerAttempt(testInfo: {fullName: string, browserId: string}, status: TestStatus): number {
        return this._testAttemptManager.registerAttempt(testInfo, status);
    }

    getLatestAttempt(testInfo: {fullName: string, browserId: string}): number {
        return this._testAttemptManager.getCurrentAttempt(testInfo);
    }

    /** If passed test result doesn't have attempt, this method registers new attempt and sets attempt number */
    provideAttempt(testResultOriginal: ReporterTestResult): ReporterTestResult {
        let formattedResult = testResultOriginal;

        if (testResultOriginal.attempt === UNKNOWN_ATTEMPT) {
            const attempt = this._testAttemptManager.registerAttempt(testResultOriginal, testResultOriginal.status);
            formattedResult = copyAndUpdate(testResultOriginal, {attempt});
        }

        return formattedResult;
    }

    private async _saveTestResultData(testResult: ReporterTestResult): Promise<ReporterTestResult> {
        if ([IDLE, RUNNING, UPDATED].includes(testResult.status)) {
            return testResult;
        }

        const actions = new PQueue();
        let testResultWithImagePaths: ReporterTestResult = testResult;

        actions.add(async () => {
            testResultWithImagePaths = await this._imagesInfoSaver.save(testResult, this._workers);
        });

        if (this._reporterConfig.saveErrorDetails && testResult.errorDetails) {
            actions.add(async () => saveErrorDetails(testResult, this._reporterConfig.path));
        }

        await actions.onIdle();

        return testResultWithImagePaths;
    }

    async addTestResult(formattedResultOriginal: ReporterTestResult): Promise<ReporterTestResult> {
        const result = this.provideAttempt(formattedResultOriginal);
        const history = result.history;
        const formattedResult = history?.length
            ? copyAndUpdate(result, {history: maskHistory(history, this._reporterConfig.secretConfigFilter)})
            : result;

        // Test result data has to be saved before writing to db, because user may save data to custom location
        const testResultWithImagePaths = await this._saveTestResultData(formattedResult);

        this._writeTestResult(testResultWithImagePaths);

        return testResultWithImagePaths;
    }

    protected _writeTestResult(testResultWithImagePaths: ReporterTestResult): void {
        // To prevent skips duplication on reporter startup
        const isImgSkipped = testResultWithImagePaths.status === SKIPPED;

        const isPreviouslySkippedTest = isImgSkipped && getTestFromDb<DbTestResult>(this._dbClient, testResultWithImagePaths)?.status === SKIPPED;

        if (!ignoredStatuses.includes(testResultWithImagePaths.status) && !isPreviouslySkippedTest) {
            if (typeof this._reporterConfig.generateBadges === 'function' && testResultWithImagePaths.attachments) {
                testResultWithImagePaths.attachments.push({
                    type: AttachmentType.Badges,
                    list: this._reporterConfig.generateBadges(testResultWithImagePaths)?.filter((badge): badge is Badge => Boolean(badge && badge.title))
                });
            }

            this._dbClient.write(testResultWithImagePaths);
        }
    }

    protected _deleteTestResultFromDb(...args: Parameters<typeof this._dbClient.delete>): void {
        this._dbClient.delete(...args);
    }

    async finalize(): Promise<void> {
        this._dbClient.close();

        const reportsSaver = this._htmlReporter.reportsSaver;

        if (reportsSaver) {
            const reportDir = this._reporterConfig.path;
            const src = path.join(reportDir, LOCAL_DATABASE_NAME);
            const dbPath = await reportsSaver.saveReportData(src, {destPath: LOCAL_DATABASE_NAME, reportDir: reportDir});
            await writeDatabaseUrlsFile(reportDir, [dbPath]);
            await fs.remove(src);
        }
    }
}
