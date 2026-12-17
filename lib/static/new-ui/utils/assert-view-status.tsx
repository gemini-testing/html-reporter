import type {TreeImage} from '@/types';
import {Icon} from '@gravity-ui/uikit';
import {
    FileArrowUp, FileCheck,
    FileExclamation,
    FileLetterX,
    FilePlus,
    FileXmark,
    SquareExclamation,
    SquareXmark
} from '@gravity-ui/icons';
import {TestStatus} from '@/constants';
import {isAcceptedByML, isInvalidRefImageError, isNoRefImageError} from '@/common-utils';
import React, {ReactNode} from 'react';

export const getAssertViewStatusIcon = (image: TreeImage | null, color = false): ReactNode => {
    if (image === null) {
        return <Icon data={SquareExclamation} width={16} className={color ? 'icon-skip' : ''}/>;
    }

    if (image.status === TestStatus.ERROR && isNoRefImageError(image.error)) {
        return <Icon data={FileLetterX} width={16} className={color ? 'icon-fail' : ''}/>;
    }

    if (image.status === TestStatus.ERROR && isInvalidRefImageError(image.error)) {
        return <Icon data={FileExclamation} width={16} className={color ? 'icon-fail' : ''}/>;
    }

    switch (image.status) {
        case TestStatus.SUCCESS:
            return <Icon data={FileCheck} width={16} className={color ? 'icon-success' : ''}/>;
        case TestStatus.STAGED:
            return <Icon data={FilePlus} width={16} className={color ? 'icon-success' : ''}/>;
        case TestStatus.COMMITED:
            return <Icon data={FileArrowUp} width={16} className={color ? 'icon-committed' : ''}/>;
        case TestStatus.FAIL:
            return <Icon data={FileXmark} width={16} className={color ? 'icon-fail' : ''}/>;
        case TestStatus.UPDATED:
            return <Icon data={FilePlus} width={16} className={color ? 'icon-updated' : ''}/>;
    }

    return <Icon data={SquareXmark} width={16}/>;
};

export const getAssertViewStatusMessage = (image: TreeImage | null): string => {
    if (image === null) {
        return 'Image is absent';
    } else if (image.status === TestStatus.ERROR && isNoRefImageError(image.error)) {
        return 'Reference not found';
    } else if (image.status === TestStatus.ERROR && isInvalidRefImageError(image.error)) {
        return 'Reference is broken';
    }

    switch (image.status) {
        case TestStatus.SUCCESS:
            return isAcceptedByML(image) ? 'Accepted by ML' : 'Images match';
        case TestStatus.STAGED:
            return 'Image is staged';
        case TestStatus.COMMITED:
            return 'Image was committed';
        case TestStatus.FAIL:
            return 'Difference detected';
        case TestStatus.UPDATED:
            return 'Reference updated';
    }

    return 'Failed to compare';
};
