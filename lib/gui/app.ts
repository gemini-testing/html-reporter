import type {Response} from 'express';

import {RunParams, TestsTreeUpdate, ToolRunner, ToolRunnerTree, UndoAcceptImagesResult} from './tool-runner';
import {TestBranch, TestEqualDiffsData, TestRefUpdateData} from '../tests-tree-builder/gui';

import type {ServerArgs} from './index';
import type {InitializationProgressHandler} from './api';
import type {TestSpec} from '../adapters/tool/types';

export class App {
    private _toolRunner: ToolRunner;

    static create<T extends App>(this: new (args: ServerArgs) => T, args: ServerArgs): T {
        return new this(args);
    }

    constructor(args: ServerArgs) {
        this._toolRunner = ToolRunner.create(args);
    }

    get data(): ToolRunnerTree | null {
        return this._toolRunner.tree;
    }

    async initialize(onProgress?: InitializationProgressHandler): Promise<void> {
        return await this._toolRunner.initialize(onProgress);
    }

    async finalize(): Promise<void> {
        return this._toolRunner.finalize();
    }

    async run(tests: TestSpec[], params: RunParams): Promise<boolean> {
        return this._toolRunner.run(tests, params);
    }

    getTestsDataToUpdateRefs(imageIds: string[] = []): TestRefUpdateData[] {
        return this._toolRunner.getTestsDataToUpdateRefs(imageIds);
    }

    getImageDataToFindEqualDiffs(imageIds: string[] = []): TestEqualDiffsData[] {
        return this._toolRunner.getImageDataToFindEqualDiffs(imageIds);
    }

    async updateReferenceImage(failedTests: TestRefUpdateData[] = []): Promise<TestBranch[]> {
        return this._toolRunner.updateReferenceImage(failedTests);
    }

    async undoAcceptImages(imageIds: TestRefUpdateData[]): Promise<UndoAcceptImagesResult> {
        return this._toolRunner.undoAcceptImages(imageIds);
    }

    async findEqualDiffs(data: TestEqualDiffsData[]): Promise<string[]> {
        return this._toolRunner.findEqualDiffs(data);
    }

    async refreshTests(): Promise<ToolRunnerTree | null> {
        await this._toolRunner.refreshTests();
        return this._toolRunner.tree;
    }

    async refreshTestsIfChanged(
        changedFiles: string[],
        removedDirectories: string[],
        onChanged: (changed: boolean) => void,
        onUpdated: (update: TestsTreeUpdate) => void
    ): Promise<void> {
        return this._toolRunner.refreshTestsIfChanged(changedFiles, removedDirectories, onChanged, onUpdated);
    }

    addClient(connection: Response): void {
        this._toolRunner.addClient(connection);
    }

    sendClientEvent(event: string, data: unknown): void {
        this._toolRunner.sendClientEvent(event, data);
    }
}
