const sizes = require('../../fixtures/screenshot-sizes/sizes');

const treeSelector = '[data-qa="suites-tree-card"]';
const modes = ['List', 'SbS', 'SbS (fit screen)', 'Only Diff', 'Switch', 'Swipe', 'Onion skin'];

describe('testplane New UI Screenshots in tree', () => {
    for (const {name, width, height} of sizes) {
        describe(name, () => {
            for (const mode of modes) {
                it(`should display screenshots in ${mode} mode`, async ({browser}) => {
                    // Keep all three comparison columns visible (the tree hides two in narrow panes).
                    const gutter = await browser.$('[data-qa="split-view-gutter-handle"]');
                    await browser.action('pointer')
                        .move({origin: gutter})
                        .down()
                        .move({x: 950, y: 400, origin: 'viewport'})
                        .up()
                        .perform();

                    const tree = await browser.$(treeSelector);
                    const select = await tree.$('[data-qa="diff-mode-container"] button');
                    await select.click();
                    await browser.$(`//*[@role="option"][normalize-space()="${mode}"]`).click();

                    for (const status of ['diff', 'missing reference', 'success']) {
                        const clearFilter = await browser.$('[data-qa="clear-name-filter"]');
                        if (await clearFilter.isExisting()) {
                            await clearFilter.click();
                        }
                        const filter = await browser.$('[data-qa="name-filter"] input');
                        await filter.setValue(`${name} ${status}`);
                        const itemId = `${name}/${status}/chrome`;
                        // Filtering is debounced; the requested item can already exist in the unfiltered tree.
                        await browser.waitUntil(async () => browser.execute((selector, id) => {
                            const items = [...document.querySelectorAll(`${selector} [data-list-item$="/chrome"]`)];
                            return items.length === 1 && items[0].getAttribute('data-list-item') === id;
                        }, treeSelector, itemId), {timeoutMsg: 'Only the requested fixture should remain in the tree'});
                        const item = await browser.$(`[data-list-item="${itemId}"]`);
                        await item.waitForDisplayed();

                        await browser.waitUntil(async () => browser.execute((selector) => {
                            const images = [...document.querySelectorAll(`${selector} img`)];
                            return images.length > 0 && images.every(image => image.complete && image.naturalWidth > 0);
                        }, treeSelector), {timeoutMsg: 'Tree screenshots should finish loading'});

                        // Check the fixture dimensions too, so a missing or wrong image cannot become a baseline.
                        const image = await item.$('img');
                        expect(await image.getProperty('naturalWidth')).toBe(width);
                        expect(await image.getProperty('naturalHeight')).toBe(height);

                        // Durations come from fixture execution and vary between runs.
                        await browser.execute((selector) => {
                            const walker = document.createTreeWalker(document.querySelector(selector), NodeFilter.SHOW_TEXT);
                            while (walker.nextNode()) {
                                if (/(Success|Failure) in /.test(walker.currentNode.parentElement.textContent)) {
                                    walker.currentNode.textContent = walker.currentNode.textContent.replace(/\d+\.\d+/, '0.00');
                                }
                            }
                        }, treeSelector);
                        await browser.action('pointer').move({x: 0, y: 0, origin: 'viewport'}).perform();
                        await tree.assertView(status.replace(' ', '-'));
                    }
                });
            }
        });
    }
});
