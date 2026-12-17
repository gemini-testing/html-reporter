import type {ComparisonDetails, DiffOptions, ImageFile} from '../types';
import type {ValueOf} from 'type-fest';

export const ErrorName = {
    GENERAL_ERROR: 'Error',
    IMAGE_DIFF: 'ImageDiffError',
    NO_REF_IMAGE: 'NoRefImageError',
    INVALID_REF_IMAGE: 'InvalidRefImageError',
    ASSERT_VIEW: 'AssertViewError'
} as const;
export type ErrorName = ValueOf<typeof ErrorName>;
export type ErrorNames = typeof ErrorName;

export interface ImageDiffError extends ComparisonDetails {
    name: ErrorNames['IMAGE_DIFF'];
    message: string;
    stack: string;
    stateName: string;
    diffOpts: DiffOptions;
    currImg: ImageFile;
    refImg: ImageFile;
    diffBuffer?: ArrayBuffer;
    diffImg?: ImageFile;
}

export interface NoRefImageError {
    name: ErrorNames['NO_REF_IMAGE'];
    stateName: string;
    message: string;
    stack?: string;
    currImg: ImageFile;
    refImg: ImageFile;
}

/** @note Can be thrown by Testplane after version 8.20.7 */
export interface InvalidRefImageError {
    name: ErrorNames['INVALID_REF_IMAGE'];
    stateName: string;
    message: string;
    stack?: string;
    currImg: ImageFile;
    refImg: ImageFile;
}
