# Screenshot sizes fixture

This report contains 80×40, 320×180 and 800×1400 screenshots. Each size has a
successful check, a comparison diff and a missing-reference error. The successful
and differing checks share a reference image.

With the reporter built and the browser Docker container running (see
`CONTRIBUTING.md`), run from the repository root:

```sh
npm run --workspace=test/func/fixtures/screenshot-sizes generate
npm run --workspace=test/func/tests testplane:screenshots-tree
```

Fixture generation intentionally exits with code 1: three checks pass and six fail.
The tests open the generated report and compare the suites tree in all seven
available diff modes. Both workspaces are included in the usual e2e commands.

To regenerate the fixture's three reference images, update only successful checks:

```sh
npm run --workspace=test/func/fixtures/screenshot-sizes generate -- --grep success --update-refs
```

Then generate the full fixture again without `--update-refs` before running the
report tests. To update the tree baselines, pass `-- --update-refs` to
`testplane:screenshots-tree`.
