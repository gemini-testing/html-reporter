const sizes = require('./sizes');

for (const {name, width, height} of sizes) {
    describe(name, () => {
        for (const status of ['success', 'diff', 'missing reference']) {
            it(status, async ({browser}) => {
                await browser.url('index.html');
                await browser.$('#screenshot').waitForExist();
                await browser.execute(({width, height, status}) => {
                    const canvas = document.querySelector('#screenshot');
                    canvas.width = width;
                    canvas.height = height;
                    const context = canvas.getContext('2d');
                    context.fillStyle = '#d5e8ff';
                    context.fillRect(0, 0, width, height);
                    context.fillStyle = '#3165a0';
                    context.fillRect(0, 0, width, 8);
                    context.fillRect(0, height - 8, width, 8);
                    context.fillStyle = status === 'diff' ? '#e87936' : '#31946b';
                    context.fillRect(width / 4, height / 4, width / 2, height / 2);
                }, {width, height, status});

                await browser.assertView(name, '#screenshot');
            });
        }
    });
}
