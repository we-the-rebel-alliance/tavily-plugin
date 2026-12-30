# Contributing

This repository is an OpenCode plugin on [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) `0.8.3`, with manifest version 2.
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
| `plugin-kit check` | conformance T0 and T1 on 2.6.7, the doc file set, the forbidden patterns and no bundled kit |
| `plugin-kit docs --check` | every generated doc section matches the manifest |

CI calls the organisation's reusable plugin workflow, `we-the-rebel-alliance/.github`'s `reusable-plugin-ci.yml`
pinned at commit `b05dc2ef3d171ecce412b4bae157f82f879744ac`, and its reusable repository check at `master`. Its `check` runs lint, typecheck, the committed bundle, the tests,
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
`git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.8.3` (commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`), and moves the pin with the contract's
release. `package-lock.json` records the same URL over `git+https`, so a runner needs no SSH key. Never copy a contract
module into this repository.

## Pull requests

One change per pull request, based on `master`, with a conventional commit (`feat:`, `fix:`, `docs:`, `chore:`). The
pull request says what changed, why, the contract section it implements, and the exact `npm run check` result.

A new method starts in `package.json` `capabilities`, then its handler in `src/handlers/`, then its tests, then
`npx plugin-kit docs`, then `npx plugin-kit check`. Every capability has tests, including its negative cases. The five
reviewed raw pass-through tools follow the access level (allow-by-default under `all`, ask under `ask-changes`, refused
under `read-only`); a tool outside the five matches no generated rule, so it asks under `ask-changes`, is refused under
`read-only` and follows the user's rules under `all` until a release adds its row and operation to the reviewed expansion.
A commit runs on plain OpenCode through the contract's permission rules: allow-by-default under `all`, asking freshly
under `ask-changes` (`metadata: { required: true, input }`, no saved answer), refused under `read-only`; it runs its own
inner call once through `createMcpActionAllowance`. Every paid preview states a structured
numeric `maxCredits` bound with unknown USD price and unverified credit-schedule provenance; never convert provider
credits to dollars or fabricate a price URL or date. Extract, Map and Crawl always request usage; when Tavily returns a
whole-number `usage.credits`, the commit returns it reconciled against `maxCredits` (`withinBound: false` when over
bound) without claiming host-authoritative settlement, and when usage is missing or unusable the result is returned
without `usage`. Never add an automatic retry for an uncertain paid call.

## Fixtures

`fixtures/conformance.json` is the plugin's evidence to the conformance kit, and `test/fixture.test.ts` replays it
through the handlers so it cannot drift. It is recorded from the plugin's synthetic two-alias runtime: there is no live
Tavily account in this repository's history, so nothing in it is a live capture, and its `$comment` says so. Rebuild it
with `npm run fixtures`. A real capture needs a signed-in Tavily account and `npx plugin-kit record`; nobody has
recorded one.

## Releases

Releases are tags, not npm packages. An annotated tag `v<version>` on a green commit of `master` starts `release.yml`,
which checks that the tag names the package's version, runs the gate, and creates the GitHub release with the packed
tarball, the conformance report and `SHA256SUMS`. A host installs
`github:we-the-rebel-alliance/tavily-plugin#<tag>`.
