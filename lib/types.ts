import type axios from 'axios';
import type {LooksSameOptions, CoordBounds} from 'looks-same';
import type {default as Testplane, TestResult, TestTag} from 'testplane';
import {BrowserFeature, DiffModeId, SaveFormat, SUITES_TABLE_COLUMNS, TestStatus, ViewMode} from './constants';
import type {HtmlReporter} from './plugin-api';
import {ImageDiffError, NoRefImageError} from './errors';
import {UiMode} from './constants/local-storage';
import {ReporterTestResult} from './adapters/test-result';

export type {Suite as TestplaneSuite} from 'testplane';

export interface HermioneTestResult extends TestResult {
    timestamp?: number;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface TestplaneTestResult extends HermioneTestResult {}

export interface ImageFileSaver {
    saveImg: (localFilePath: string, options: {destPath: string; reportDir: string}) => string | Promise<string>;
}

export interface ReportsSaver {
    saveReportData: (localDbPath: string, options: {destPath: string; reportDir: string}) => string | Promise<string>;
}

export interface SnapshotsSaver {
    saveSnapshot: (localFilePath: string, options: {destPath: string; reportDir: string}) => string | Promise<string>;
}

export interface ErrorDetails {
    title: string;
    data?: unknown;
    filePath: string;
}

export interface ImageSize {
    width: number;
    height: number;
}

export interface ImageFile {
    path: string;
    size: ImageSize;
}

export interface RefImageFile extends ImageFile {
    /**
     * @note defined if testplane >= 8.13.0
     */
    relativePath?: string;
}

export interface ImageBuffer {
    buffer: Buffer;
}

export interface ImageBase64 {
    base64: string;
    size: ImageSize
}

export interface DiffOptions extends LooksSameOptions {
    current: string;
    reference: string;
    diffColor: string;
}

export interface TestError {
    name: string;
    message: string;
    /**
     * @note defined if testplane >= 8.11.0
     */
    snippet?: string;
    stack?: string;
    stateName?: string;
    details?: ErrorDetails
    screenshot?: ImageBase64 | ImageFile
}

export interface ComparisonMeta {
    mlModel?: string;
    /** Vertical offset of the highlighted regions on the reference image, in pixels. */
    referenceOffsetY?: number;
}

export interface ComparisonDetails {
    /** Locations for the clickable diff bubbles. */
    diffClusters?: CoordBounds[];
    /** Inclusive pixel bounds on the actual image, used for persistent outlines. */
    diffRects?: CoordBounds[];
    meta?: ComparisonMeta;
    differentPixels?: number;
    diffRatio?: number;
}

export interface ImageInfoDiff extends ComparisonDetails {
    status: TestStatus.FAIL;
    stateName: string;
    /**
     * @note Ref image is absent in pwt test results
     */
    refImg?: RefImageFile;
    expectedImg: ImageFile;
    actualImg: ImageFile;
    diffImg?: ImageFile | ImageBuffer;
    diffOptions: DiffOptions;
}

interface AssertViewSuccess {
    stateName: string;
    refImg: RefImageFile;
}

export interface AssertViewSuccessWithDiffData extends AssertViewSuccess, ComparisonDetails {
    currImg: ImageFile;
    diffImg: ImageFile;
}

export interface ImageInfoSuccess {
    status: TestStatus.SUCCESS;
    stateName: string;
    /**
     * @note Ref image is absent in pwt test results
     */
    refImg?: RefImageFile;
    diffClusters?: CoordBounds[];
    expectedImg: ImageFile;
    actualImg?: ImageFile;
}

export interface ImageInfoSuccessWithDiffData extends ImageInfoSuccess, ComparisonDetails {
    actualImg: ImageFile;
    diffImg: ImageFile;
}

export interface ImageInfoPageSuccess {
    status: TestStatus.SUCCESS;
    actualImg: ImageFile | ImageBase64;
}

export interface ImageInfoPageError {
    status: TestStatus.ERROR;
    actualImg: ImageFile | ImageBase64;
}

export interface ImageInfoNoRef {
    status: TestStatus.ERROR;
    error?: TestError;
    stateName: string;
    /**
     * @note Ref image is absent in pwt test results
     */
    refImg?: RefImageFile;
    actualImg: ImageFile;
}

export interface ImageInfoUpdated {
    status: TestStatus.UPDATED;
    stateName: string;
    refImg: RefImageFile;
    actualImg: ImageFile;
    expectedImg: ImageFile;
}

export type ImageInfoWithState = ImageInfoDiff | ImageInfoSuccess | ImageInfoSuccessWithDiffData | ImageInfoNoRef | ImageInfoUpdated;

export type ImageInfoFull = ImageInfoWithState | ImageInfoPageSuccess | ImageInfoPageError;

export type ImageInfo =
    | Omit<ImageInfoDiff, 'status' | 'stateName'>
    | Omit<ImageInfoSuccess, 'status' | 'stateName'>
    | Omit<ImageInfoSuccessWithDiffData, 'status' | 'stateName'>
    | Omit<ImageInfoNoRef, 'status' | 'stateName'>
    | Omit<ImageInfoPageSuccess, 'status' | 'stateName'>;

export type AssertViewResult = (AssertViewSuccess | AssertViewSuccessWithDiffData | ImageDiffError | NoRefImageError) & {isUpdated?: boolean};

// Types used when building tests trees, built by our server and used on frontend side
interface TreeImageCommon {
    id: string;
    /** @note Corresponding ResultEntity id */
    parentId: string;
}

export interface TreeImageSuccess extends TreeImageCommon {
    status: TestStatus.SUCCESS;
    stateName: string;
    expectedImg: ImageFile;
    refImg?: RefImageFile;
}

export interface TreeImageSuccessWithDiffData extends TreeImageSuccess, ComparisonDetails {
    actualImg: ImageFile;
    diffImg: ImageFile;
}

export interface TreeImageUpdated extends TreeImageCommon {
    status: TestStatus.UPDATED;
    stateName: string;
    expectedImg: ImageFile;
    refImg: RefImageFile;
}

export interface TreeImageStaged extends TreeImageCommon {
    status: TestStatus.STAGED;
    stateName: string;
    actualImg: ImageFile;
    refImg: RefImageFile;
}

export interface TreeImageCommitted extends TreeImageCommon {
    status: TestStatus.COMMITED;
    stateName: string;
    actualImg: ImageFile;
    refImg: RefImageFile;
}

export interface TreeImageError extends TreeImageCommon {
    status: TestStatus.ERROR;
    stateName?: string;
    actualImg: ImageFile;
    error?: TestError;
    refImg?: RefImageFile;
}

export interface TreeImageDiff extends TreeImageCommon, ComparisonDetails {
    status: TestStatus.FAIL;
    stateName: string;
    diffImg: ImageFile;
    actualImg: ImageFile;
    expectedImg: ImageFile;
    /** @note Ref image is absent in pwt test results */
    refImg?: RefImageFile;
}

export interface TreeImagePageSuccess extends TreeImageCommon {
    stateName?: never;
    status: TestStatus.SUCCESS;
    actualImg: ImageFile;
}

export type TreeImage =
    | TreeImageSuccess
    | TreeImageSuccessWithDiffData
    | TreeImagePageSuccess
    | TreeImageDiff
    | TreeImageError
    | TreeImageUpdated
    | TreeImageStaged
    | TreeImageCommitted;

export interface TestSpecByPath {
    testPath: string[];
    browserId: string;
}

export interface HtmlReporterApi {
    htmlReporter: HtmlReporter;
}

export interface ErrorPattern {
    name: string;
    pattern: string;
}

export interface PluginDescription {
    name: string;
    component: string;
    point?: string;
    position?: 'after' | 'before' | 'wrap';
    config?: Record<string, unknown>;
}

export interface CustomGuiItem {
    type: string;
    controls: {label: string; value: string;}[];
    initialize?: (data: {
        testplane: Testplane,
        /**
         * @deprecated Use `testplane` instead
         */
        hermione: Testplane,
        ctx: object
    }) => void | Promise<void>;
    action: (data: {
        testplane: Testplane,
        /**
         * @deprecated Use `testplane` instead
         */
        hermione: Testplane,
        ctx: object,
        control: object
    }) => void | Promise<void>;
}

type AxiosPost = typeof axios['post'];
type AxiosRequestOptions = Parameters<AxiosPost>[2];

export interface StaticImageAccepterConfig {
    enabled: boolean;
    repositoryUrl: string;
    pullRequestUrl: string;
    /** Static Accepter v1 service URL. Required when moduleUrl is absent. */
    serviceUrl?: string;
    /** Runtime ESM module URL that enables Static Accepter v2. */
    moduleUrl?: string;
    axiosRequestOptions?: AxiosRequestOptions;
    meta: Record<string, unknown>;
}

export interface StaticImageAccepterRequest extends Pick<StaticImageAccepterConfig, 'repositoryUrl' | 'pullRequestUrl'> {
    message: string;
    meta?: StaticImageAccepterConfig['meta'];
    imagesInfo: Array<{
        /**
         * @note base64
         */
        image: string;
        /**
         * @note relative to repository root
         */
        path: string;
    }>;
}

export interface Badge {
    title?: string;
    url?: string;
    icon?: string;
}

export type GenerateBadges = (suite: ReporterTestResult) => Array<Badge | null>;
/** Return true to mask, a string to replace, false to keep, or undefined to apply the default filter. */
export type SecretConfigFilter = (value: string, path: string) => boolean | string | undefined;

export interface ReporterConfig {
    baseHost: string;
    commandsWithShortHistory: string[];
    secretConfigFilter: SecretConfigFilter | null;
    customGui: Record<string, CustomGuiItem[]>;
    customScripts: (() => void)[];
    defaultView: ViewMode;
    diffMode: DiffModeId;
    enabled: boolean;
    errorPatterns: ErrorPattern[];
    lazyLoadOffset: number | null;
    metaInfoBaseUrls: Record<string, string>;
    path: string;
    plugins: PluginDescription[];
    pluginsEnabled: boolean;
    saveErrorDetails: boolean;
    saveFormat: SaveFormat;
    yandexMetrika: { enabled?: boolean; counterNumber: null | number };
    staticImageAccepter: StaticImageAccepterConfig;
    uiMode: UiMode | null;
    generateBadges: GenerateBadges | null;
}

export type ReporterOptions = Omit<ReporterConfig, 'errorPatterns'> & {errorPatterns: (string | ErrorPattern)[]};

export type StoreReporterConfig = Omit<ReporterConfig, 'errorPatterns'> & {errorPatterns: (ErrorPattern & {regexp: RegExp})[]}

export interface DbUrlsJsonData {
    dbUrls: string[];
    jsonUrls: string[];
}

export type RawSuitesRow = [
    suitePath: string,
    suiteName: string,
    name: string,
    suiteUrl: string,
    metaInfo: string,
    history: string,
    description: string,
    error: string,
    skipReason: string,
    imagesInfo: string,
    screenshot: number,
    multipleTabs: number,
    status: string,
    timestamp: number,
    duration: number,
    attachments: string,
];

export type LabeledSuitesRow = {
    [K in (typeof SUITES_TABLE_COLUMNS)[number]['name']]: string;
};

export interface BrowserItem {
    id: string;
    versions: string[];
}

export enum TestStepKey {
    Name = 'n',
    Args = 'a',
    Duration = 'd',
    IsFailed = 'f',
    Children = 'c',
    IsGroup = 'g',
    TimeStart = 'ts',
    Repeat = 'r'
}

export interface TestStepCompressed {
    /** Adapter hints for masking, removed before saving the report. */
    argSelectors?: string[];
    nameInput?: {start: number; end: number; selector?: string};
    [TestStepKey.Name]: string;
    [TestStepKey.Args]: string[];
    [TestStepKey.Duration]: number;
    [TestStepKey.TimeStart]: number;
    [TestStepKey.IsFailed]: boolean;
    [TestStepKey.IsGroup]: boolean;
    [TestStepKey.Children]?: TestStepCompressed[];
    [TestStepKey.Repeat]?: number;
}

export enum AttachmentType {
    Snapshot = 0,
    Badges = 1,
    Tags = 2
}

export interface SnapshotAttachment {
    type: AttachmentType.Snapshot;
    path: string;
    maxWidth: number;
    maxHeight: number;
}

export interface BadgesAttachment {
    type: AttachmentType.Badges;
    list?: Badge[];
}

export interface TagsAttachment {
    type: AttachmentType.Tags;
    list: TestTag[];
}

export type Attachment = SnapshotAttachment | BadgesAttachment | TagsAttachment;

export interface ApiErrorResponse {
    error: {
        message: string;
    };
}

type ApiResponse<T> = ApiErrorResponse | {
    data: T;
};

export interface UpdateTimeTravelSettingsRequest {
    useRecommendedSettings: boolean;
}

export type UpdateTimeTravelSettingsResponse = ApiResponse<{
    browserFeatures: Record<string, BrowserFeature[]>;
}>;
