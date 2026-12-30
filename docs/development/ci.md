# CI

The repository's workflows run on the organisation's runners. Every job asks for `boxd-public` by name, and a pull
request from a fork waits for approval before it runs there. `ci.yml` calls the organisation's reusable plugin CI pinned
at commit `b05dc2ef3d171ecce412b4bae157f82f879744ac` and its reusable repository check at `master`, because the
organisation's own required check reviews each of them; `release.yml` calls the reusable plugin release pinned to commit
`676c58ee37ae4d3661ffca68150f37bfe84adabc`, the commit that was reviewed; [Release](release.md) covers the release.

## `ci.yml`, on every pull request, every push to `master` and the merge queue

| Job | Runs | Proves |
|---|---|---|
| `plugin` | `reusable-plugin-ci.yml` on `boxd-public`, with `install: true` and `opencode-version: "2.6.7"` | lint, typecheck, the committed bundle, the tests, `plugin-kit check`, the generated docs, the docs site build, actionlint and the OpenCode 2.6.7 install |
| `pack` | `npm ci --ignore-scripts`, then `npm run test:pack` | the packed tarball carries the right files, and its `./server` entry loads as a plugin |
| `brand` | `npm ci --ignore-scripts`, then `npm run check:brand` | no committed file names another product's brand, and the guard fails on a planted name |
| `docs` | the pinned docs tools, `mkdocs build --strict`, then the built-site font check | every page the nav names exists, every link resolves, and the site carries its fonts without asking a font host |
| `repo-check` | `reusable-repository-check.yml` on `boxd-public`, with `kind: plugin` | the repository meets the organisation's standards: README sections and managed header, AGENTS.md baseline, CODEOWNERS, MkDocs pins, workflow pins, house style and brand neutrality |
| `ci` | compares the five | the required check: it passes only when `plugin`, `pack`, `brand`, `docs` and `repo-check` all passed |

The calling job is `plugin`, not `ci`: a called workflow's checks report as `<caller> / <callee>` (`plugin / check`,
`plugin / ci`), and the organisation's ruleset requires a check named exactly `ci`, which the aggregate job carries.
`ci` carries `if: always()` and compares the result of each job it needs, so a failed or skipped job fails the required
check instead of skipping it green. It needs `plugin`, `pack`, `brand`, `docs` and `repo-check`.

The reusable `check` rebuilds `dist/` and fails when `git diff --exit-code dist/` finds the committed bundle stale. A Git
install builds nothing, so the committed bundle is what a host runs.

The runner's egress signs TLS with a certificate of its own, and Node trusts only its bundled roots, so `ci.yml` and
`docs.yml` set `NODE_EXTRA_CA_CERTS` to the runner's CA bundle for their own jobs.

## `docs.yml`, on a push to `master` and on a manual run

The `build` job installs the pinned docs tools and runs `mkdocs build --strict`, then uploads the Pages artifact. The
`deploy` job runs `actions/deploy-pages` only from a push to `master`, so a manual run from another branch builds the
site and stops. The site is at **https://we-the-rebel-alliance.github.io/tavily-plugin/**.

## Locally

The same commands CI runs:

```sh
npm ci --ignore-scripts
npm run check

python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

`package-lock.json` resolves plugin-contract over `git+https`, so a local checkout needs no SSH key and no URL rewrite.
