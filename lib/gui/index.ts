import type {CommanderStatic} from '@gemini-testing/commander';

import * as server from './server';
import * as utils from '../server-utils';
import {openBrowser} from './open-browser';

import type {ToolAdapter} from '../adapters/tool';

const {logError} = utils;

export interface GuiCliOptions {
    autoRun: boolean;
    watch?: boolean;
    open: unknown;
    port: number;
    hostname: string;
}

export interface ServerArgs {
    paths: string[];
    toolAdapter: ToolAdapter;
    cli: {
        options: GuiCliOptions;
        tool: CommanderStatic;
    }
}

export default (args: ServerArgs): void => {
    server.start(args)
        .then(({url, ready}) => Promise.all([ready, args.cli.options.open && openBrowser(url)]))
        .catch((err: unknown) => {
            logError(err as Error);
            process.exit(1);
        });
};
