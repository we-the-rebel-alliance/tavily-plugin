# Contributing

This repository is an OpenCode plugin on [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v0.
The contract is
[docs/reference/contract.md](https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/docs/reference/contract.md),
the bar for every plugin repository is
[docs/reference/plugin-standard.md](https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/docs/reference/plugin-standard.md),
and [AGENTS.md](AGENTS.md) is the working guide.

## Set up and check

You need Node 24.

```sh
npm ci --ignore-scripts
npm run check
```

`npm run check` runs the whole gate:

| Step | What it proves |
|---|---|
| `npm run lint` | Biome's recommended rules pass over every source, test, script and workflow |
| `npm run typecheck` | the sources and tests typecheck under strict settings |
| `npm run check:brand` | no file names another product, and the guard fails on a planted name |
| `npm run bundle` | `dist/index.js` is built from `src/index.ts` with esbuild and committed |
| `npm test` | the manifest, accounts, provider, options, handlers, web search, skills and fixture tests pass |
| `npm run test:pack` | the packed tarball carries the right files and its `./server` entry loads as a plugin |
| `plugin-kit check` | conformance T0 and T1 on 2.5.1, the doc file set, the forbidden patterns and no bundled kit |
| `plugin-kit docs --check` | every generated doc section matches the manifest |

CI calls the organisation's reusable plugin workflow, `we-the-rebel-alliance/.github`'s `reusable-plugin-ci.yml`, and
its reusable repository check at `master`. Its `check` runs lint, typecheck, the committed bundle, the tests,
`plugin-kit check` and the generated docs check; local `pack`, `brand`, `docs` and `repo-check` jobs run
`npm run test:pack`, `npm run check:brand`, `mkdocs build --strict` and the repository standards check; the required
check `ci` passes only when all five did. One full check at a time on a shared machine:
`flock /tmp/opencode/p4b-check.lock -c 'npm run check'`.

The docs site builds with the pinned tools too:

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

`--strict` fails on a warning: a page the `nav` does not name, or a link that resolves nowhere.

## The contract pin

`package.json` pins the contract to its release tag,
`git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.0.0-beta`, and moves the pin with the contract's
release. `package-lock.json` records the same URL over `git+https`, so a runner needs no SSH key. Never copy a contract
module into this repository.

## Pull requests

One change per pull request, based on `master`, with a conventional commit (`feat:`, `fix:`, `docs:`, `chore:`). The
pull request says what changed, why, the contract section it implements, and the exact `npm run check` result.

A new method starts in `package.json` `capabilities`, then its handler in `src/handlers/`, then its tests, then
`npx plugin-kit docs`, then `npx plugin-kit check`. Every capability has tests, including its negative cases. A new
Tavily tool is covered by `mcp:*` until its own row is added.

## Fixtures

`fixtures/conformance.json` is the plugin's evidence to the conformance kit, and `test/fixture.test.ts` replays it
through the handlers so it cannot drift. It is recorded from the plugin's synthetic two-alias runtime: there is no live
Tavily account in this repository's history, so nothing in it is a live capture, and its `$comment` says so. Rebuild it
with `npm run fixtures`. A real capture needs a signed-in Tavily account and `npx plugin-kit record`; nobody has
recorded one.

## Releases

Releases are tags, not npm packages. A release is prepared in one pull request,
`chore(release): prepare vX.Y.Z`: the version in `package.json` and `package-lock.json`, the `CHANGELOG.md` section, and
`npx plugin-kit docs` if the manifest changed. Once it is merged and CI passed, the lead runs
`npx plugin-kit release <version>` on `master`, which checks the version and the changelog section and cuts the tag
locally, and the owner pushes it. The release workflow checks that the tag names the package's version, runs the gate,
and creates the GitHub release with the packed tarball, the conformance report and `SHA256SUMS`. A host installs
`github:we-the-rebel-alliance/tavily-plugin#v<version>`.
