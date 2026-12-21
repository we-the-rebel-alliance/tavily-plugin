# Testing

The tests use Node 24's own test runner. Run them all with:

```sh
npm test
```

They need no network, no Tavily account and no sign-in: the provider reads are driven by a fake OpenCode runtime, and the
conformance fixture is synthetic.

## What proves what

| Test | Proves |
|---|---|
| `test/manifest.test.ts` | the package, the manifest shape, the method classes, the actions coverage and the fixed-context line |
| `test/accounts.test.ts` | one server per alias, the names, the URL, `oauth` and `timeout.execution` |
| `test/provider.test.ts` | each MCP state's signal, the redaction, and the single live read |
| `test/options.test.ts` | the plugin options and their refusals |
| `test/probe.test.ts`, `test/status.test.ts` | the real handlers |
| `test/actions.test.ts` | the five spend pairs: each preview's exact call and credit cost, each commit's revalidation and vendor forwarding, every input's multibyte plan under the 64 KiB limit, the planId's single use, cross-account refusal, the 500-character `changes` bound, and a real `register`, `verifyGrant` and `act` run over all five actions |
| `test/unit/grant.test.ts` | the grant verifier: single use, no memory fallback, the host's key, and a private key never trusted |
| `test/account-events.test.ts` | `status` writes one sign-in event per changed alias, with the call's trace, and none for a repeated state |
| `test/websearch.test.ts` | the web search default |
| `test/unit/skills.test.ts` | the YAML loader and skill registration |
| `test/unit/exports.test.ts` | every exported name is read by a file other than the one that exports it |
| `test/unit/docs.test.ts` | every install tag and tested release a page names is the manifest's, every test file is named here, and no page names a missing page |
| `test/unit/dependencies.test.ts` | the lockfile resolves no cross-spawn below 7.1.0, and the manifest holds it with an override |
| `test/unit/notice.test.ts` | `NOTICE` names every package the bundle inlines, with its verbatim licence |
| `test/bundle.test.ts` | the committed bundle carries the `.skill.transform` literal |
| `test/host/skills.test.ts`, `test/host/surfaces.test.ts` | the skills, both server shapes and `status`/`probe` on the real 2.6.4 host |
| `test/fixture.test.ts` | the conformance fixture replays through the handlers |
| `test/pack/pack.test.mjs` | the packed tarball's files, and that its `./server` entry imports |

## The fixture

`fixtures/conformance.json` is the plugin's evidence to the conformance kit, and `test/fixture.test.ts` replays it
through the handlers so it cannot drift. It records every spend action's preview and commit, and one valid grant with
#40's four refusals. It is recorded from the plugin's synthetic two-alias runtime: no live Tavily account stands behind
it and every Tavily tool answers a synthetic result, so nothing in it is a live capture and no credit was spent, and its
`$comment` says so. Rebuild it with
`npm run fixtures`, and check that it needs no redaction with `npx plugin-kit record --check`. A real capture needs a
signed-in Tavily account; nobody has recorded one.

## The gate

`npm run check` is the whole gate: lint, typecheck, the brand guard, the committed bundle, the tests, the pack test,
`plugin-kit check` and `plugin-kit docs --check`. [CI](ci.md) runs it, and the docs job builds the site and proves its
self-hosted fonts beside it.

Run one full check at a time on a shared machine:

```sh
flock /tmp/opencode/p4b-check.lock -c 'npm run check'
```

## The docs site

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

A generated section under `<!-- generated:<section> -->` markers is edited in `package.json`, never in the page: run
`npx plugin-kit docs` and commit the result.
