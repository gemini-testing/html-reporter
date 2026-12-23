'use strict';

const proxyquire = require('proxyquire');

describe('lib/gui entrypoint', () => {
    const sandbox = sinon.createSandbox();

    afterEach(() => sandbox.restore());

    it('should exit on discovery failure while the browser is still opening', async () => {
        let failDiscovery;
        const ready = new Promise((_, reject) => {
            failDiscovery = reject;
        });
        ready.catch(() => {});
        const url = 'http://localhost:4444';
        const openBrowser = sandbox.stub().returns(new Promise(() => {}));
        const logError = sandbox.stub();
        const exit = sandbox.stub(process, 'exit');
        const gui = proxyquire('lib/gui', {
            './server': {start: sandbox.stub().resolves({url, ready})},
            './open-browser': {openBrowser},
            '../server-utils': {logError}
        }).default;

        gui({cli: {options: {open: true}}});
        await new Promise(resolve => setImmediate(resolve));
        assert.calledOnceWith(openBrowser, url);

        const error = new Error('test discovery failed');
        failDiscovery(error);
        await new Promise(resolve => setImmediate(resolve));

        assert.calledOnceWith(logError, error);
        assert.calledOnceWith(exit, 1);
    });
});
