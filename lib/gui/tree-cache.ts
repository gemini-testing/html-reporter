import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import {createGunzip, gzip} from 'node:zlib';
import fs from 'fs-extra';
import {version} from '../../package.json';
import type {ServerArgs} from './index';
import type {ToolRunnerTree} from './tool-runner';
import {logger} from '../common-utils';
import {getSelectedSets} from '../adapters/tool/testplane/sets';

type Snapshot = Pick<ToolRunnerTree, 'tree' | 'timestamp' | 'date'>;
type Preview = (metadata: string) => AsyncIterable<string | Buffer>;
const schemaVersion = 3;
const checksumBytes = 32;
const compress = promisify(gzip);
const warnWriteError = (error: Error): void => {
    logger.warn(`Could not save GUI tree cache: ${error.message}`);
};

function hasValidReferences({suites, browsers, results, images}: Snapshot['tree']): boolean {
    const hasNode = (byId: Record<string, {id: string}>, id: string): boolean =>
        typeof id === 'string' && byId[id]?.id === id;
    const hasNodes = (byId: Record<string, {id: string}>, ids: string[]): boolean =>
        Array.isArray(ids) && ids.every(id => hasNode(byId, id));

    for (const nodes of [suites, browsers, results, images]) {
        if (!nodes.byId || !hasNodes(nodes.byId, nodes.allIds)) {
            return false;
        }
    }

    return (
        hasNodes(suites.byId, suites.allRootIds) &&
        suites.allIds.every(id => {
            const {parentId, suiteIds, browserIds} = suites.byId[id];
            return (
                (parentId === null || hasNode(suites.byId, parentId)) &&
                (suiteIds === undefined || hasNodes(suites.byId, suiteIds)) &&
                (browserIds === undefined || hasNodes(browsers.byId, browserIds))
            );
        }) &&
        browsers.allIds.every(id => {
            const {parentId, resultIds} = browsers.byId[id];
            return hasNode(suites.byId, parentId) && hasNodes(results.byId, resultIds);
        }) &&
        results.allIds.every(id => {
            const {parentId, imageIds} = results.byId[id];
            return hasNode(browsers.byId, parentId) && hasNodes(images.byId, imageIds);
        }) &&
        images.allIds.every(id => hasNode(results.byId, images.byId[id].parentId))
    );
}

// The cache is only used for previewing tests, never for running them.
export class GuiTreeCache {
    private readonly _path: string;
    private readonly _key: string;
    private _pendingWrite = Promise.resolve();

    constructor({paths, cli, toolAdapter}: ServerArgs) {
        this._path = path.resolve(toolAdapter.reporterConfig.path, '.gui-tree-cache');
        const {config, grep, tag, set, browser, require: requires} = cli.tool || {};
        this._key = createHash('sha256').update(JSON.stringify({
            schemaVersion,
            version,
            cwd: process.cwd(),
            tool: toolAdapter.toolName,
            paths,
            config,
            grep: grep?.toString(),
            tag: typeof tag === 'function' ? tag.toString() : tag,
            sets: getSelectedSets(set),
            browser,
            requires,
            browserIds: toolAdapter.config.browserIds,
            baseHost: toolAdapter.reporterConfig.baseHost
        })).digest('hex');
    }

    private _checksum(contents: Buffer): Buffer {
        return createHash('sha256').update(this._key).update(contents).digest();
    }

    async read(): Promise<Preview | null> {
        try {
            const file = await fs.readFile(this._path);
            const contents = file.subarray(checksumBytes);
            // Verify the exact compressed bytes before committing any response headers.
            if (!file.subarray(0, checksumBytes).equals(this._checksum(contents))) {
                return null;
            }

            return async function* (metadata) {
                yield metadata.slice(0, -1) + ',';
                const stream = createGunzip({chunkSize: 1024 * 1024});
                stream.end(contents);
                yield* stream;
            };
        } catch {
            // A missing, corrupt or outdated cache must not prevent normal startup.
            return null;
        }
    }

    async write(data: ToolRunnerTree | null): Promise<void> {
        if (!data) {
            return;
        }

        try {
            const {tree, timestamp, date} = data;
            const snapshot: Snapshot = {
                tree,
                timestamp,
                date
            };
            // Capture the mutable tree now, then save snapshots in refresh order.
            // The opening brace and live GUI settings come from the request.
            const json = hasValidReferences(tree) ? JSON.stringify(snapshot).slice(1) : null;
            this._pendingWrite = this._pendingWrite.then(() => this._save(json)).catch(warnWriteError);

            return this._pendingWrite;
        } catch (error) {
            warnWriteError(error as Error);
        }
    }

    private async _save(json: string | null): Promise<void> {
        if (json === null) {
            await fs.remove(this._path);
            return;
        }

        const temporaryPath = `${this._path}.${randomUUID()}.tmp`;
        try {
            const contents = await compress(json);
            await fs.outputFile(temporaryPath, Buffer.concat([this._checksum(contents), contents]));
            await fs.rename(temporaryPath, this._path);
        } finally {
            await fs.remove(temporaryPath).catch(() => undefined);
        }
    }
}
