import path from 'path';
import type {Database, Statement} from '@gemini-testing/sql.js';
import makeDebug from 'debug';
import fs from 'fs-extra';
import NestedError from 'nested-error-stacks';

import {getShortMD5} from './common-utils';
import {TestStatus, DB_SUITES_TABLE_NAME, SUITES_TABLE_COLUMNS, LOCAL_DATABASE_NAME, DATABASE_URLS_JSON_NAME, DB_CURRENT_VERSION, DB_COLUMNS} from './constants';
import {createTablesQuery, selectAllSuitesQuery} from './db-utils/common';
import {setDatabaseVersion} from './db-utils/migrations';
import type {Attachment, ImageInfoFull, TestError, TestStepCompressed, RawSuitesRow} from './types';
import type {HtmlReporter} from './plugin-api';
import {ReporterTestResult} from './adapters/test-result';
import {DbTestResultTransformer} from './adapters/test-result/transformers/db';
import {makeSqlDatabaseFromFile} from './db-utils/server';

const debug = makeDebug('html-reporter:sqlite-client');

interface QueryParams {
    select?: string;
    where?: string;
    orderBy?: string;
    orderDescending?: boolean;
    limit?: number;
    noCache?: boolean;
}

interface DeleteParams {
    where?: string;
}

export interface TestHistorySpec {
    suitePath: string[];
    browserId: string;
}

type StoredAttempt = TestHistorySpec & {status: TestStatus; timestamp: number};

export interface DbTestResult {
    description?: string | null;
    error?: TestError;
    history: TestStepCompressed[];
    imagesInfo: ImageInfoFull[];
    metaInfo: Record<string, unknown>;
    multipleTabs: boolean;
    /* Browser name. Example: `"chrome"` */
    name: string;
    screenshot: boolean;
    skipReason?: string;
    status: TestStatus;
    /* Last part of `suitePath`. Example: `"Test 1"` */
    suiteName: string;
    /* Segments of full test name. Example: `["Title", "Test 1"]` */
    suitePath: string[];
    suiteUrl: string;
    /* Unix time in ms. Example: `1700563430266` */
    timestamp: number;
    /* Duration in ms. Example: `1601` */
    duration: number;
    attachments: Attachment[];
}

interface SqliteClientOptions {
    // TODO: get rid of htmlReporter in the future
    htmlReporter: HtmlReporter;
    reportPath: string;
    reuse?: boolean;
}

export class SqliteClient {
    private readonly _db: Database;
    private readonly _dbPath: string;
    private readonly _insertSuitesStatement: Statement;
    private _queryCache: Map<string, unknown>;
    private _transformer: DbTestResultTransformer;

    static async create<T extends SqliteClient>(
        this: { new(db: Database, dbPath: string, transformer: DbTestResultTransformer): T },
        options: SqliteClientOptions
    ): Promise<T> {
        const {htmlReporter, reportPath} = options;
        const dbPath = path.resolve(reportPath, LOCAL_DATABASE_NAME);
        const dbUrlsJsonPath = path.resolve(reportPath, DATABASE_URLS_JSON_NAME);

        let db: Database;

        try {
            if (!options.reuse) {
                await Promise.all([
                    fs.remove(dbPath),
                    fs.remove(dbUrlsJsonPath)
                ]);
            }

            await fs.ensureDir(reportPath);

            db = await makeSqlDatabaseFromFile(options.reuse ? dbPath : null);
            debug('db connection opened');

            createTablesQuery().forEach((query) => db.run(query));

            Object.defineProperty(db, 'transaction', {value: (cb: unknown) => cb});

            if (!options.reuse) {
                setDatabaseVersion(db, DB_CURRENT_VERSION);
            }
        } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
            throw new NestedError(`Error creating database at "${dbPath}"`, err);
        }

        const transformer = new DbTestResultTransformer({baseHost: htmlReporter.config.baseHost});

        return new this(db, dbPath, transformer);
    }

    constructor(db: Database, dbPath: string, transformer: DbTestResultTransformer) {
        this._db = db;
        this._dbPath = dbPath;
        this._queryCache = new Map();
        this._transformer = transformer;

        const placeholders = Array(SUITES_TABLE_COLUMNS.length).fill('?').join(', ');
        this._insertSuitesStatement = this._db.prepare(`INSERT INTO ${DB_SUITES_TABLE_NAME} VALUES (${placeholders})`);
    }

    getRawConnection(): Database {
        return this._db;
    }

    close(): void {
        fs.writeFileSync(this._dbPath, this._db.run('VACUUM').export());

        debug('db connection closed');

        this._db.close();
    }

    query<T = unknown>(queryParams: QueryParams = {}, ...queryArgs: string[]): T | undefined {
        const {select, where, orderBy, orderDescending, limit, noCache = false} = queryParams;
        const cacheKey = (!noCache && getShortMD5(`${select}#${where}#${orderBy}${orderDescending}${queryArgs.join('#')}`)) as string;

        if (!noCache && this._queryCache.has(cacheKey)) {
            return this._queryCache.get(cacheKey) as T;
        }

        const sentence = `SELECT ${select || '*'} FROM ${DB_SUITES_TABLE_NAME}`
            + this._createSentence({where, orderBy, orderDescending, limit});

        const getStatement = this._db.prepare(sentence);
        const result = getStatement.getAsObject(queryArgs);
        getStatement.free();

        const resultValues = Object.values(result);
        const isEmptyObject = resultValues.length && resultValues.every(value => typeof value === 'undefined');

        if (isEmptyObject) {
            return;
        }

        if (!noCache) {
            this._queryCache.set(cacheKey, result);
        }

        return result as T;
    }

    getAllSuites(): RawSuitesRow[] {
        const statement = this._db.prepare(`${selectAllSuitesQuery()} ORDER BY ${DB_COLUMNS.TIMESTAMP} ASC, rowid ASC`);
        const rows: RawSuitesRow[] = [];

        while (statement.step()) {
            const row = statement.get();
            if (Array.isArray(row)) {
                rows.push(row as RawSuitesRow);
            }
        }
        statement.free();

        return rows;
    }

    getSuitesByTests(tests: TestHistorySpec[]): RawSuitesRow[] {
        if (!tests.length) {
            return [];
        }

        const [result] = this._db.exec(`
            ${selectAllSuitesQuery()}
            WHERE (${DB_COLUMNS.SUITE_PATH}, ${DB_COLUMNS.NAME}) IN (
                SELECT json_extract(value, '$.suitePath'), json_extract(value, '$.browserId')
                FROM json_each(?)
            )
            ORDER BY ${DB_COLUMNS.TIMESTAMP} ASC, rowid ASC
        `, [JSON.stringify(tests)]);

        return (result?.values ?? []) as RawSuitesRow[];
    }

    write(testResult: ReporterTestResult): void {
        const dbTestResult = this._transformer.transform(testResult);
        const values = this._createValuesArray(dbTestResult);

        this._insertSuitesStatement.run(values);
    }

    delete(deleteParams: DeleteParams = {}, ...deleteArgs: string[]): void {
        const sentence = `DELETE FROM ${DB_SUITES_TABLE_NAME}`
            + this._createSentence(deleteParams);

        this._db.run(sentence, deleteArgs);
    }

    deleteLastTestResult(test: StoredAttempt): void {
        const {where, args} = this._lastAttemptCondition(test);
        this.delete({where}, ...args);
    }

    updateLastTestResult(test: StoredAttempt, update: Pick<DbTestResult, 'imagesInfo' | 'status' | 'metaInfo'>): void {
        const {where, args} = this._lastAttemptCondition(test);
        this._db.run(
            `UPDATE ${DB_SUITES_TABLE_NAME} SET ${DB_COLUMNS.IMAGES_INFO} = ?, ${DB_COLUMNS.STATUS} = ?, ${DB_COLUMNS.META_INFO} = ? WHERE ${where}`,
            [JSON.stringify(update.imagesInfo), update.status, JSON.stringify(update.metaInfo), ...args]
        );
    }

    private _lastAttemptCondition(test: StoredAttempt): {where: string; args: string[]} {
        const where = [
            `${DB_COLUMNS.SUITE_PATH} = ?`,
            `${DB_COLUMNS.NAME} = ?`,
            `${DB_COLUMNS.STATUS} = ?`,
            `${DB_COLUMNS.TIMESTAMP} = ?`
        ].join(' AND ');

        return {
            where: `rowid = (SELECT rowid FROM ${DB_SUITES_TABLE_NAME} WHERE ${where} ORDER BY rowid DESC LIMIT 1)`,
            args: [JSON.stringify(test.suitePath), test.browserId, test.status, test.timestamp.toString()]
        };
    }

    private _createSentence(params: { where?: string; orderBy?: string; orderDescending?: boolean; limit?: number }): string {
        let sentence = '';

        if (params.where) {
            sentence += ` WHERE ${params.where}`;
        }

        if (params.orderBy) {
            sentence += ` ORDER BY ${params.orderBy} ${params.orderDescending ? 'DESC' : 'ASC'}`;
        }

        if (params.limit) {
            sentence += ` LIMIT ${params.limit}`;
        }

        return sentence;
    }

    private _createValuesArray(testResult: DbTestResult): (string | number | null)[] {
        return SUITES_TABLE_COLUMNS.reduce<(string | number | null)[]>((acc, {name}) => {
            const value = testResult[name as keyof DbTestResult];
            if (value === undefined || value === null) {
                acc.push(null);
                return acc;
            }
            switch (value.constructor) {
                case Array:
                case Object:
                    acc.push(JSON.stringify(value));
                    break;
                case Boolean:
                    acc.push(value ? 1 : 0);
                    break;
                default:
                    acc.push(value as string | number);
            }
            return acc;
        }, []);
    }
}
