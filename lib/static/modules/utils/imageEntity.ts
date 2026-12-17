import type {TreeImage, TreeImageDiff, TreeImageSuccessWithDiffData} from '@/types';
import {TestStatus} from '@/constants';

export const isSuccessWithDiffData = (image: TreeImage): image is TreeImageSuccessWithDiffData =>
    image?.status === TestStatus.SUCCESS && 'diffImg' in image && Boolean(image.diffImg);

export const canAcceptSuccessfulDiff = (image: TreeImage): boolean =>
    isSuccessWithDiffData(image) && Boolean(image.actualImg?.path);

export const hasDiffRects = (image?: TreeImage | null): image is TreeImageDiff & Required<Pick<TreeImageDiff, 'diffRects'>> =>
    image?.status === TestStatus.FAIL && Boolean(image.diffRects?.length);

class LinkCache {
    private static cache: Record<string, HTMLLinkElement | undefined> = {};

    private static createPreloadLink(url: string): HTMLLinkElement {
        const link = document.createElement('link');

        link.rel = 'preload';
        link.as = 'image';
        link.href = url;

        document.head.appendChild(link);

        return link;
    }

    static register(url: string): void {
        if (LinkCache.cache[url]) {
            return;
        }

        LinkCache.cache[url] = LinkCache.createPreloadLink(url);
    }

    static dispose(url: string): void {
        LinkCache.cache[url]?.remove();

        delete LinkCache.cache[url];
    }
}

// TODO: remove export when old ui is removed
export function preloadImage(url: string): () => void {
    LinkCache.register(url);

    return () => LinkCache.dispose(url);
}

export function preloadImageEntity(image: TreeImage): () => void {
    const disposeCallbacks: (() => void)[] = [];

    if ('expectedImg' in image) {
        disposeCallbacks.push(preloadImage(image.expectedImg.path));
    }

    if ('actualImg' in image) {
        disposeCallbacks.push(preloadImage(image.actualImg.path));
    }

    if ('diffImg' in image) {
        disposeCallbacks.push(preloadImage(image.diffImg.path));
    }

    if ('refImg' in image && image.refImg) {
        disposeCallbacks.push(preloadImage(image.refImg.path));
    }

    return () => disposeCallbacks.forEach(dispose => dispose());
}
