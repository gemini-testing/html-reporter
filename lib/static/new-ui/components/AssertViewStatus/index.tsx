import React, {ReactNode} from 'react';
import type {TreeImage} from '@/types';
import styles from './index.module.css';
import {getAssertViewStatusIcon, getAssertViewStatusMessage} from '@/static/new-ui/utils/assert-view-status';

interface AssertViewStatusProps {
    image: TreeImage | null;
}

export function AssertViewStatus({image}: AssertViewStatusProps): ReactNode {
    return <div className={styles.container}>{getAssertViewStatusIcon(image)}<span data-qa="assert-view-status">{getAssertViewStatusMessage(image)}</span></div>;
}
