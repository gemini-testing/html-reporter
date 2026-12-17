import _ from 'lodash';
import {ERROR, FAIL, SUCCESS, TestStatus, UNKNOWN_SESSION_ID, UPDATED} from '../../../constants';
import {ReporterTestResult} from '../index';
import type Testplane from 'testplane';
import type {TestTag} from 'testplane';
import type {Suite, Test} from 'testplane';
import type {Test as TestplaneTest, Config} from 'testplane';
import type {
    AssertViewSuccessWithDiffData,
    Attachment,
    ComparisonDetails,
    ErrorDetails,
    ImageBase64,
    ImageFile,
    ImageInfoDiff,
    ImageInfoFull,
    ImageInfoSuccessWithDiffData,
    ImageInfoNoRef,
    ImageInfoPageError,
    ImageInfoPageSuccess,
    ImageInfoSuccess,
    ImageInfoUpdated,
    TestError,
    TestplaneTestResult,
    TestStepCompressed
} from '../../../types';
import {AttachmentType} from '../../../types';
import {
    getError,
    hasUnrelatedToScreenshotsErrors,
    isImageDiffError,
    isInvalidRefImageError,
    isNoRefImageError
} from '../../../common-utils';
import {getSuitePath} from '../../../plugin-utils';
import {extractErrorDetails} from '../utils';
import path from 'path';
import type {ValueOf} from 'type-fest';

import {getHistory, wrapSkipComment, getSkipComment} from './history';

export const getStatus = (eventName: ValueOf<Testplane['events']>, events: Testplane['events'], testResult: TestplaneTestResult): TestStatus => {
    if (eventName === events.TEST_PASS) {
        return TestStatus.SUCCESS;
    } else if (eventName === events.TEST_PENDING) {
        return TestStatus.SKIPPED;
    } else if (eventName === events.RETRY || eventName === events.TEST_FAIL) {
        return hasUnrelatedToScreenshotsErrors(testResult.err as Error) ? TestStatus.ERROR : TestStatus.FAIL;
    } else if (eventName === events.TEST_BEGIN) {
        return TestStatus.RUNNING;
    }
    return TestStatus.IDLE;
};

const extractTags = (testResult: TestplaneTest | TestplaneTestResult): TestTag[] => {
    const list: TestTag[] = [];

    let current: Test | Suite | TestplaneTestResult | null = testResult;

    while (current && typeof current.getTags === 'function') {
        const tags = current?.getTags();

        if (tags && tags.length > 0) {
            list.unshift(...tags);
        }

        current = current.parent;
    }

    return list;
};

const comparisonFields = ['diffClusters', 'diffRects', 'meta', 'differentPixels', 'diffRatio'] as const satisfies readonly (keyof ComparisonDetails)[];

const hasDiffData = (result: object): result is AssertViewSuccessWithDiffData =>
    'currImg' in result && 'diffImg' in result && Boolean(result.diffImg);

export interface TestplaneTestResultAdapterOptions {
    attempt: number;
    status: TestStatus;
    duration: number;
    saveHistoryMode?: Config['saveHistoryMode'];
}

export class TestplaneTestResultAdapter implements ReporterTestResult {
    private _testResult: TestplaneTest | TestplaneTestResult;
    private _errorDetails: ErrorDetails | null;
    private _timestamp: number;
    private _attempt: number;
    private _status: TestStatus;
    private _duration: number;
    private _saveHistoryMode?: Config['saveHistoryMode'];

    static create(
        this: new (testResult: TestplaneTest | TestplaneTestResult, options: TestplaneTestResultAdapterOptions) => TestplaneTestResultAdapter,
        testResult: TestplaneTest | TestplaneTestResult,
        options: TestplaneTestResultAdapterOptions
    ): TestplaneTestResultAdapter {
        return new this(testResult, options);
    }

    constructor(testResult: TestplaneTest | TestplaneTestResult, {attempt, status, duration, saveHistoryMode}: TestplaneTestResultAdapterOptions) {
        this._testResult = testResult;
        this._errorDetails = null;
        this._timestamp = (this._testResult as TestplaneTestResult).startTime
            ?? (this._testResult as TestplaneTestResult).timestamp
            ?? Date.now();
        this._status = status;

        const browserVersion = _.get(this._testResult, 'meta.browserVersion', this._testResult.browserVersion);

        _.set(this._testResult, 'meta.browserVersion', browserVersion);

        this._attempt = attempt;
        this._duration = duration;

        this._saveHistoryMode = saveHistoryMode;
    }

    get fullName(): string {
        return this._testResult.fullTitle();
    }

    get skipReason(): string {
        return wrapSkipComment(getSkipComment(this._testResult as TestplaneTestResult));
    }

    get status(): TestStatus {
        return this._status;
    }

    get sessionId(): string {
        return (this._testResult as TestplaneTestResult).sessionId || UNKNOWN_SESSION_ID;
    }

    get browserId(): string {
        return this._testResult.browserId;
    }

    get imagesInfo(): ImageInfoFull[] {
        const {assertViewResults = []} = this._testResult as TestplaneTestResult;

        const imagesInfo: ImageInfoFull[] = assertViewResults.map((assertResult): ImageInfoFull => {
            if (isImageDiffError(assertResult)) {
                const diffBufferImg = assertResult.diffBuffer ? {buffer: assertResult.diffBuffer as Buffer} : undefined;
                const diffImg = assertResult.diffImg ?? diffBufferImg;

                return {
                    status: FAIL,
                    stateName: assertResult.stateName,
                    refImg: assertResult.refImg,
                    actualImg: assertResult.currImg,
                    ...(diffImg ? {diffImg} : {}),
                    expectedImg: _.clone(assertResult.refImg),
                    diffOptions: assertResult.diffOpts,
                    ..._.pick(assertResult, comparisonFields)
                } satisfies ImageInfoDiff;
            } else if (isNoRefImageError(assertResult)) {
                return {
                    status: ERROR,
                    stateName: assertResult.stateName,
                    error: _.pick(assertResult, ['message', 'name', 'stack']),
                    refImg: assertResult.refImg,
                    actualImg: assertResult.currImg
                } satisfies ImageInfoNoRef;
            } else if (isInvalidRefImageError(assertResult)) {
                return {
                    status: ERROR,
                    stateName: assertResult.stateName,
                    error: _.pick(assertResult, ['message', 'name', 'stack']),
                    refImg: assertResult.refImg,
                    actualImg: assertResult.currImg
                } satisfies ImageInfoNoRef;
            } else if (hasDiffData(assertResult)) {
                return {
                    status: SUCCESS,
                    stateName: assertResult.stateName,
                    refImg: assertResult.refImg,
                    expectedImg: _.clone(assertResult.refImg),
                    actualImg: assertResult.currImg,
                    diffImg: assertResult.diffImg,
                    ..._.pick(assertResult, comparisonFields)
                } satisfies ImageInfoSuccessWithDiffData;
            } else if ((assertResult as {isUpdated?: boolean}).isUpdated) {
                return {
                    status: UPDATED,
                    stateName: assertResult.stateName,
                    refImg: assertResult.refImg,
                    expectedImg: _.clone(assertResult.refImg),
                    actualImg: (assertResult as {currImg: ImageFile}).currImg
                } satisfies ImageInfoUpdated;
            } else {
                const {currImg} = assertResult as {currImg?: ImageFile};
                return {
                    status: SUCCESS,
                    stateName: assertResult.stateName,
                    refImg: assertResult.refImg,
                    expectedImg: _.clone(assertResult.refImg),
                    ...(currImg ? {actualImg: currImg} : {})
                } satisfies ImageInfoSuccess;
            }
        });

        if (this.screenshot) {
            imagesInfo.push({
                status: _.isEmpty(getError(this.error)) ? SUCCESS : ERROR,
                actualImg: this.screenshot
            } satisfies ImageInfoPageSuccess | ImageInfoPageError as ImageInfoPageSuccess | ImageInfoPageError);
        }

        return imagesInfo;
    }

    get attempt(): number {
        return this._attempt;
    }

    get history(): TestStepCompressed[] {
        return getHistory((this._testResult as TestplaneTestResult).history, this._saveHistoryMode);
    }

    get error(): undefined | TestError {
        return (this._testResult as TestplaneTestResult).err;
    }

    get imageDir(): string {
        // TODO: remove toString after publish major version
        return this._testResult.id.toString();
    }

    get state(): {name: string} {
        return {name: this._testResult.title};
    }

    get testPath(): string[] {
        return getSuitePath(this._testResult.parent).concat(this._testResult.title);
    }

    get id(): string {
        return this.testPath.concat(this.browserId, this.attempt.toString()).join(' ');
    }

    get screenshot(): ImageBase64 | undefined {
        return _.get(this._testResult, 'err.screenshot');
    }

    get description(): string | undefined {
        return (this._testResult as TestplaneTestResult).description;
    }

    get meta(): Record<string, unknown> {
        return (this._testResult as TestplaneTestResult).meta ?? {};
    }

    get errorDetails(): ErrorDetails | null {
        if (!_.isNil(this._errorDetails)) {
            return this._errorDetails;
        }

        this._errorDetails = extractErrorDetails(this);

        return this._errorDetails;
    }

    get file(): string {
        return path.relative(process.cwd(), this._testResult.file);
    }

    get url(): string | undefined {
        return (this._testResult as TestplaneTestResult).meta?.url as string | undefined;
    }

    get multipleTabs(): boolean {
        return true;
    }

    get timestamp(): number {
        return this._timestamp;
    }

    set timestamp(timestamp) {
        if (!_.isNumber(this._timestamp)) {
            this._timestamp = timestamp ?? 0;
        }
    }

    get duration(): number {
        return this._duration;
    }

    get attachments(): Attachment[] {
        const tagsList = extractTags(this._testResult);

        if (tagsList.length > 0) {
            return [
                {
                    type: AttachmentType.Tags,
                    list: tagsList
                }
            ];
        }

        return [];
    }
}
