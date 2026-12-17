export enum LocalStorageKey {
    UIMode = 'ui-mode',
    TimeTravelUseRecommendedSettings = 'time-travel-use-recommended-settings',
    Theme = 'app.theme',
}

export enum Theme {
    System = 'system',
    Light = 'light',
    Dark = 'dark',
}

export const TIME_TRAVEL_PLAYER_VISIBILITY_KEY = 'time-travel-player-visibility';
export const DIFF_RECTS_VISIBILITY_KEY = 'diff-rects-visibility';
export const TWO_UP_DIFF_VISIBILITY_KEY = '2up-diff-visibility';
export const TWO_UP_FIT_MODE_KEY = '2up-fit-mode';
export const HIDE_TREE_VIEW_SCREENSHOTS = 'hide-tree-view-screenshots';
export const DISABLE_TREE_SCREENSHOTS_MAGNIFIER = 'disable-tree-screenshots-magnifier';
export const ERROR_BREAK_LINES = 'error-break-lines';
export const TESTPLANE_CONFIG_BREAK_LINES = 'testplane-config-break-lines';
export const TESTPLANE_CONFIG_EXPAND_ALL = 'testplane-config-expand-all';
export const SUITES_PAGE_DIFF_MODE_KEY = 'app.suitesPage.diffMode';
export const VISUAL_CHECKS_PAGE_DIFF_MODE_KEY = 'app.visualChecksPage.diffMode';
export const SUITES_PAGE_EXPANDED_SECTIONS_KEY = 'app.suitesPage.expandedSectionsById';

export enum UiMode {
    Old = 'old',
    New = 'new',
}
