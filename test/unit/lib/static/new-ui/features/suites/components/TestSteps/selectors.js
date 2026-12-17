const {getTestSteps, getStepsExpandedById} = require('lib/static/new-ui/features/suites/components/TestSteps/selectors');
const {ToolName, TestStatus} = require('lib/constants');

describe('ML comparison in test steps', () => {
    const image = {
        id: 'card', stateName: 'card', status: TestStatus.SUCCESS, meta: {mlModel: 'default@1'},
        expectedImg: {path: 'reference.png'}, actualImg: {path: 'actual.png'}, diffImg: {path: 'original.png'}
    };

    it('should offer the original images in a collapsed step even when command history is absent', () => {
        const [step] = getTestSteps.resultFunc(ToolName.Testplane, {id: 'result'}, [image]);

        assert.deepEqual(step.data.labels, [{text: 'Accepted by ML', color: 'green'}]);
        assert.equal(step.children[0].data.result, image);
        assert.isFalse(getStepsExpandedById.resultFunc([step], {})[step.id]);
        assert.isTrue(getStepsExpandedById.resultFunc([step], {[step.id]: true})[step.id]);
    });

    it('should keep a non-ML successful diff reviewable without an ML label', () => {
        const saved = {...image, meta: undefined};
        const [step] = getTestSteps.resultFunc(ToolName.Testplane, {id: 'result'}, [saved]);

        assert.isUndefined(step.data.labels);
        assert.equal(step.children[0].data.result, saved);
        assert.isFalse(getStepsExpandedById.resultFunc([step], {})[step.id]);
    });

    it('should collapse only the accepted assertion when the same test also fails', () => {
        const failure = {id: 'title', stateName: 'title', status: TestStatus.FAIL, meta: image.meta};
        const history = [image, failure].map(({stateName}) => ({n: 'assertView', a: [stateName]}));
        const steps = getTestSteps.resultFunc(ToolName.Testplane, {id: 'result', history}, [image, failure]);
        const expanded = getStepsExpandedById.resultFunc(steps, {});

        assert.lengthOf(steps, 2);
        assert.deepEqual(steps[0].data.labels, [{text: 'Accepted by ML', color: 'green'}]);
        assert.isFalse(expanded[steps[0].id]);
        assert.isTrue(expanded[steps[1].id]);
        assert.isUndefined(steps[1].data.labels);
    });
});
