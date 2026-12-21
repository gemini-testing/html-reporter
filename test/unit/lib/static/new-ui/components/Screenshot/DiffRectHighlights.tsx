import React from 'react';
import {fireEvent, render} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {mkConnectedComponent} from '../../../utils';
import {DiffModeSelector} from '@/static/new-ui/components/DiffModeSelector';
import {getAssertViewStatusMessage} from '@/static/new-ui/utils/assert-view-status';
import {DIFF_RECTS_VISIBILITY_KEY, DiffModes, TestStatus} from '@/constants';
import {AssertViewResult} from '@/static/new-ui/components/AssertViewResult';
import type {TreeImage, TreeImageDiff} from '@/types';

describe('Diff highlights', () => {
    const actualImg = {path: 'actual.png', size: {width: 67, height: 35}};
    const expectedImg = {path: 'expected.png', size: {width: 67, height: 36}};
    const image: TreeImageDiff = {
        status: TestStatus.FAIL, stateName: 'card', id: 'card', parentId: 'test',
        actualImg, expectedImg, refImg: expectedImg, diffImg: {...expectedImg, path: 'diff.png'},
        diffClusters: [], differentPixels: 8, diffRatio: 0.01
    };
    const diffRects = [
        {left: 32, top: 2, right: 46, bottom: 27},
        {left: 66, top: 34, right: 66, bottom: 34}
    ];
    const storageKey = 'html-reporter:' + DIFF_RECTS_VISIBILITY_KEY;
    const mode = DiffModes.THREE_UP.id;
    const renderDetails = (result: TreeImage): ReturnType<typeof mkConnectedComponent> => mkConnectedComponent(
        <MemoryRouter>
            <DiffModeSelector image={result}/>
            <AssertViewResult diffMode={mode} result={result} />
        </MemoryRouter>,
        {initialState: {}}
    );
    const originalObserver = window.ResizeObserver;
    const resize = new Map<Element, () => void>();

    beforeEach(() => {
        window.ResizeObserver = class {
            constructor(private readonly callback: ResizeObserverCallback) {}
            observe(element: Element): void {
                resize.set(element, () => this.callback([], this));
            }
            disconnect(): void {}
            unobserve(): void {}
        };
    });
    afterEach(() => {
        window.ResizeObserver = originalObserver;
        resize.clear();
        window.localStorage.removeItem(storageKey);
    });

    it('draws inclusive, non-square and single-pixel regions and offsets only the reference', () => {
        const {container, getByRole} = renderDetails({...image, diffRects, meta: {referenceOffsetY: 1}});
        const outlines = (): SVGPathElement[] => Array.from(container.querySelectorAll('svg[aria-hidden="true"] path[d^="M32"]'));
        assert.lengthOf(outlines(), 3);
        assert.deepEqual(outlines().map(p => p.getAttribute('transform')), ['translate(0 1)', null, null]);
        for (const path of outlines()) {
            assert.equal(path.getAttribute('d'), 'M32 2H47V28H32ZM66 34H67V35H66Z');
        }

        const button = getByRole('button', {name: 'Diff highlights'});
        assert.exists(button.closest('[data-qa="diff-mode-container"]'));
        assert.equal(button.getAttribute('aria-pressed'), 'true');
        fireEvent.click(button);
        assert.lengthOf(outlines(), 0);
        assert.lengthOf(container.querySelectorAll('img'), 3);
        assert.equal(button.getAttribute('aria-pressed'), 'false');
        fireEvent.click(button);
        assert.lengthOf(outlines(), 3);
    });

    it('fades the actual outline with its screenshot in Onion Skin', () => {
        const {container, getByRole} = mkConnectedComponent(<AssertViewResult
            result={{...image, diffRects, meta: {referenceOffsetY: 1}}} diffMode={DiffModes.ONION_SKIN.id} />, {initialState: {}});
        const [expected, actual] = Array.from(container.querySelectorAll('img'));
        const slider = getByRole('slider');

        fireEvent.keyDown(slider, {key: 'Home', keyCode: 36});

        assert.equal(actual.parentElement?.style.opacity, '0');
        assert.exists(actual.parentElement?.querySelector('path[vector-effect]'));
        assert.equal(expected.parentElement?.style.opacity, '');
        assert.exists(expected.parentElement?.querySelector('path[transform="translate(0 1)"]'));
    });

    it('persists visibility across viewers and remounts', () => {
        const first = renderDetails({...image, diffRects});
        const toggle = {name: 'Diff highlights'};
        fireEvent.click(first.getByRole('button', toggle));
        assert.equal(window.localStorage.getItem(storageKey), 'false');
        first.unmount();

        const second = renderDetails({...image, diffRects});
        const button = second.getByRole('button', toggle);
        assert.equal(button.getAttribute('aria-pressed'), 'false');
        assert.isNull(second.container.querySelector('path[vector-effect]'));
        fireEvent.click(button);
        assert.equal(window.localStorage.getItem(storageKey), 'true');
        assert.lengthOf(second.container.querySelectorAll('path[vector-effect]'), 3);
    });

    it('resizes the overlay to the displayed image inside its container', () => {
        const {container, getByRole, queryByRole} = render(<AssertViewResult result={{...image, diffRects}}
            diffMode={DiffModes.ONLY_DIFF.id} />);
        assert.isNull(queryByRole('button', {name: 'Diff highlights'}));
        const img = getByRole('img');
        Object.defineProperties(img, {offsetWidth: {value: 34}, offsetHeight: {value: 18}, offsetLeft: {value: 4}});
        resize.get(img)?.();
        const svg = container.querySelector('svg');
        assert.equal(svg?.style.width, '34px');
        assert.equal(svg?.style.height, '18px');
        assert.equal(svg?.style.left, '4px');
        assert.equal(svg?.getAttribute('viewBox'), '0 0 67 36');
    });

    it('shows the original three images for an ML match without redrawing the diff', () => {
        const result = {...image, status: TestStatus.SUCCESS, meta: {mlModel: 'default@1'}} as const;
        const {container, queryByRole} = renderDetails(result);

        assert.equal(getAssertViewStatusMessage(result), 'Accepted by ML');

        const paths = Array.from(container.querySelectorAll('img'), img => img.getAttribute('src'));
        assert.deepEqual(paths, ['expected.png', 'actual.png', 'diff.png']);
        assert.isNull(queryByRole('button', {name: 'Diff highlights'}));
    });

    it('keeps the original viewer for failures with no rectangles', () => {
        const {queryByRole, container} = renderDetails(image);
        assert.isNull(queryByRole('button', {name: 'Diff highlights'}));
        assert.lengthOf(container.querySelectorAll('img'), 3);
        assert.isNull(container.querySelector('svg path[vector-effect="non-scaling-stroke"]'));
    });
});
