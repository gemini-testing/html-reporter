import {expect} from 'chai';
import {inflateSync, strFromU8} from 'fflate';

import {snapshotShareUrl} from '@/static/new-ui/features/suites/components/SnapshotsPlayer/share-url';

describe('snapshotShareUrl', () => {
    it('preserves the signed URL and shares nested step timing without command arguments', () => {
        const path = 'https://artifacts.example/report/snapshot.zip?signature=a%2Bb';
        const url = new URL(snapshotShareUrl(path, [{
            n: 'Open', ts: 1730000000000, d: 450, a: ['private argument'], f: false, g: true,
            c: [{n: 'Проверить', ts: 1730000000016, d: 213, a: [], f: true, g: false}]
        }]));

        const payload = new URLSearchParams(url.hash.slice(1)).get('s1') as string;
        expect(JSON.parse(strFromU8(inflateSync(Buffer.from(payload, 'base64url'))))).to.deep.equal([
            ['Open', 1730000000000, 450], ['Проверить', 16, 213, 3]
        ]);
        url.hash = '';
        expect(url.href).to.equal(path);
        expect(snapshotShareUrl(path, [])).to.equal(path);
    });
});
