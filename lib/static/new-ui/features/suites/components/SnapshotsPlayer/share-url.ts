import {deflateSync, strFromU8, strToU8} from 'fflate';
import {TestStepCompressed} from '@/types';

// Here, we encode history steps data into the #hash in share URL, because time travel zip itself doesn't have steps data
// TODO: get rid of this once we have network requests debugger right in the report
export function snapshotShareUrl(path: string, history: TestStepCompressed[] = []): string {
    const url = new URL(path, document.baseURI);
    if (!history.length) {
        return url.href;
    }

    const rows: Array<[string, number, number, number?]> = [];
    let previousStart = 0;
    function append(steps: TestStepCompressed[], depth: number): void {
        for (const step of steps) {
            const start = step.ts ?? previousStart;
            const name = step.r ? `${step.n} ×${step.r}` : step.n;
            const row: [string, number, number, number?] = [name, start - previousStart, step.d ?? 0];
            const flags = depth * 2 + Number(Boolean(step.f));
            if (flags) {
                row.push(flags);
            }
            rows.push(row);
            previousStart = start;
            if (step.c) {
                append(step.c, depth + 1);
            }
        }
    }
    append(history, 0);
    const compressed = deflateSync(strToU8(JSON.stringify(rows)), {level: 9});
    const encoded = btoa(strFromU8(compressed, true)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const fragment = new URLSearchParams(url.hash.slice(1));
    fragment.set('s1', encoded);
    url.hash = fragment.toString();

    return url.href;
}
