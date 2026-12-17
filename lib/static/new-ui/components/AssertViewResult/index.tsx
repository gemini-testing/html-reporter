import React, {ReactNode} from 'react';
import classNames from 'classnames';

import {hasDiffRects, isSuccessWithDiffData} from '@/static/modules/utils/imageEntity';
import type {TreeImage} from '@/types';
import {DiffModeId, TestStatus} from '@/constants';
import {DiffViewer} from '../DiffViewer';
import {DiffRectHighlights} from '../Screenshot/DiffRectHighlights';
import {Screenshot} from '@/static/new-ui/components/Screenshot';
import {ImageLabel} from '@/static/new-ui/components/ImageLabel';
import {getImageDisplayedSize} from '@/static/new-ui/utils';
import styles from './index.module.css';

interface AssertViewResultProps {
    result: TreeImage;
    style?: React.CSSProperties;
    diffMode: DiffModeId;
    labelClassName?: string;
    magnifier?: React.RefObject<HTMLElement>
}

export function AssertViewResult({result, diffMode, style, labelClassName, magnifier}: AssertViewResultProps): ReactNode {
    if (result.status === TestStatus.FAIL || isSuccessWithDiffData(result)) {
        const viewer = (
            <DiffViewer
                labelClassName={labelClassName}
                diffMode={diffMode}
                magnifier={magnifier}
                {...result}
            />
        );
        if (hasDiffRects(result)) {
            return <DiffRectHighlights rects={result.diffRects}
                referenceOffsetY={result.meta?.referenceOffsetY} referencePath={result.expectedImg.path}>
                {viewer}
            </DiffRectHighlights>;
        }
        return viewer;
    }

    if (result.status === TestStatus.ERROR || (result.status === TestStatus.SUCCESS && !('expectedImg' in result))) {
        return (
            <div className={styles.screenshotContainer}>
                <ImageLabel className={labelClassName} title={'Actual'} subtitle={getImageDisplayedSize(result.actualImg)} />
                <Screenshot
                    stopClickPropagation={false}
                    magnifier={magnifier}
                    containerStyle={style}
                    containerClassName={classNames(styles.screenshot, 'image-outline')}
                    image={result.actualImg}
                />
            </div>
        );
    }

    if (result.status === TestStatus.SUCCESS || result.status === TestStatus.UPDATED) {
        return (
            <div className={styles.screenshotContainer}>
                <ImageLabel className={labelClassName} title={'Expected'} subtitle={getImageDisplayedSize(result.expectedImg)} />
                <Screenshot
                    stopClickPropagation={false}
                    magnifier={magnifier}
                    containerStyle={style}
                    containerClassName={classNames(styles.screenshot, 'image-outline')}
                    image={result.expectedImg}
                />
            </div>
        );
    }

    if (result.status === TestStatus.STAGED) {
        return (
            <div className={styles.screenshotContainer}>
                <ImageLabel className={labelClassName} title={'Staged'} subtitle={getImageDisplayedSize(result.actualImg)} />
                <Screenshot
                    stopClickPropagation={false}
                    magnifier={magnifier}
                    containerStyle={style}
                    containerClassName={styles.screenshot}
                    image={result.actualImg}
                />
            </div>
        );
    }

    if (result.status === TestStatus.COMMITED) {
        return (
            <div className={styles.screenshotContainer}>
                <ImageLabel className={labelClassName} title={'Committed'} subtitle={getImageDisplayedSize(result.actualImg)} />
                <Screenshot
                    stopClickPropagation={false}
                    magnifier={magnifier}
                    containerStyle={style}
                    containerClassName={styles.screenshot}
                    image={result.actualImg}
                />
            </div>
        );
    }

    return null;
}
