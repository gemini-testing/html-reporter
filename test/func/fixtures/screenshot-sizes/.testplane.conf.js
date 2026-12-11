const path = require('path');
const _ = require('lodash');
const {getFixturesConfig} = require('../fixtures.testplane.conf');

module.exports = _.merge(getFixturesConfig(__dirname, 'screenshot-sizes'), {
    // Successful and differing checks share a reference; missing-reference checks have none.
    screenshotsDir: test => path.join(__dirname, 'screens', test.title === 'missing reference' ? 'missing' : 'reference'),
    plugins: {
        'html-reporter-tester': {
            diffMode: '3-up-scaled-to-fit'
        }
    }
});
