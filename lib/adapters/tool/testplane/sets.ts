export function getSelectedSets(sets: string[] | string = []): string[] {
    const value = process.env.TESTPLANE_SETS || process.env.HERMIONE_SETS;

    return ([] as string[]).concat(sets, value ? value.split(/, */) : []);
}
