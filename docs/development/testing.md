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
| `test/probe.test.ts`, `test/status.test.ts` | the real handlers, including the genuinely uncharged `status`, `accounts_list` and `probe` reads with no cost field |
| `test/actions.test.ts` | the five spend pairs: each preview's exact call and structured `maxCredits` cost with unknown USD price and unverified schedule, each commit's exact recomputation of reviewed input, cost, parties and summary, automatic `include_usage: true` and refusal of false, HTTP and HTTPS addresses, research `files` with names and sizes first in the preview, optional `usage.credits` (omitted when missing or unusable, `withinBound: false` when over bound), no retry on an uncertain or timed-out call, supported and newly advertised unknown raw tools within the access authority, declared input limits just below, at and above the bound with zero over-bound requests, the exported opt-in `createCreditBudgetedCaller` guard with an explicit configured limit below, at and above the previewed ceiling, zero over-budget provider requests, credit reconciliation, overspend deficit preservation across simultaneous settlement order, retention of the reserved ceiling on prefix, untyped refusal and provider-shaped failures after an accepted job and on an explicit local decline, delayed mutation of the caller's commit input pinned to a fresh validated planId, commit-method matching for recorded plans and refusal of extra commit fields, no default cap, fail-closed unverifiable cost shapes, and bypass refusals for unwrapped plans, prefixed, raw and unknown method names including undeclared plan-like names and non-manifest MCP routes, an active host execution USD ceiling failing closed on all five unknown-price credit plans with zero requests, the deterministic local metered provider double for all five routes with exact units and citations preserved across a fresh registration, declined and replayed commits with no extra spend, a lost reply whose late result is counted once with no second job after manual release, allow-by-default permissions under `all` with `ask-changes` asking and `read-only` refusing, and commits running through `createMcpActionAllowance` |
| `test/metered.test.ts` | synthetic metered calls with structured numeric credit bounds, confirmed spend versus denied calls and zero provider calls, cited synthetic research with reconciled usage, the reviewed five-tool expansion, routing of every raw pass-through tool, and the bounded plan/commit route for all five capabilities |
| `test/connection.test.ts` | the presentation sidecar's truthful scope descriptions, requested versus verified scopes, a wrong-account connection case, neutral and alternate brand screens |
| `test/unit/grant.test.ts` | the grant verifier: single use, no memory fallback, the host's key, and a private key never trusted |
| `test/account-events.test.ts` | `status` writes one sign-in event per changed alias, with the call's trace, and none for a repeated state |
| `test/websearch.test.ts` | the web search default |
| `test/unit/skills.test.ts` | the YAML loader, skill registration, descriptions, access-level wording, research `files`, optional `usage`, no-retry wording, and tool names and examples against the manifest |
| `test/unit/exports.test.ts` | every exported name is read by a file other than the one that exports it |
| `test/unit/docs.test.ts` | every install tag a page names is the package's, the host is exactly 2.6.7 with no tested claim, every test file is named here, and no page names a missing page |
| `test/unit/dependencies.test.ts` | the lockfile resolves no cross-spawn below 7.1.0, and the manifest holds it with an override |
| `test/unit/notice.test.ts` | `NOTICE` names every package the bundle inlines, with its verbatim licence |
| `test/bundle.test.ts` | the committed bundle carries the `.skill.transform` literal |
| `test/host/skills.test.ts`, `test/host/surfaces.test.ts` | the skills, both server shapes and `status`/`probe` on the real 2.6.7 host |
| `test/host/mcp-routes.test.ts` | the current source dist and exact packed tarball version on the real embedded SDK 2.6.7 host with a counted loopback MCP fixture: registered known and newly advertised unknown raw tools under `all`, `ask-changes` and `read-only`, with reject and approve answers and zero backend calls before approval |
| `test/conformance/synthetic-fixture.test.ts` | the programmatic `syntheticProviderFixture` factory: immutable pre-factory expectation and exact descriptor, freezing, field and kind validation, one supplied factory invocation with one argument, clean and test-instrumented contract copies where the owning kit serialise observer compares complete declarations and actual callbacks including unexpected fetch, all private substitution controls, trust, all five billed commit and raw MCP positive inputs, independent explicit expected charges, operation/account/target and before-after state, exact synthetic responses and simulated usage credits, complete sibling isolation, preservation of caller values, rejection of unknown arguments, wrong aliases, foreign servers and wrong payloads, complete unchanged state and effects with a sentinel personal ledger for every refusal, exact complete ordered raw boundary traces including three malformed calls through refused-success-refused, attempt counts separate from application, opt-in newer-kit options and status, deterministic permission answers and negative controls for wrong results, accounts, targets, states, rejections and counts |
| `test/host/fixture-host.test.ts` | the byte-checked packed tarball entry on the real embedded SDK 2.6.7 host against counted loopback MCP fixtures delegated to the synthetic adapter: zero provider attempts or effects and the complete unchanged state from activation through status and probe to the first action, all five plan and commit pairs and all five raw MCP routes on both profiles through registered doors, exact attempted calls and server/alias routing, complete ledger transitions, exact complete preview responses including budget follow-up previews and exact complete commit responses with simulated credit usage, plan replay with zero second attempts, fresh permission decisions scoped to exact actions, resources and displayed inputs with no dispatch before approval, explicit decline and once approval, the opt-in credit budget guard below, at and above every ceiling, an ambiguous lost reply whose ceiling exceeds the charge that retains the full reservation without a retry, and negative controls rejecting pre-status work, wrong permission display, wrong trust or empty recipients |
| `test/fixture.test.ts` | the conformance fixture replays through the handlers |
| `test/pack/pack.test.mjs` | the packed tarball's files, and that its `./server` and `./budget` entries import |

## The fixture

`fixtures/conformance.json` is the plugin's evidence to the conformance kit, and `test/fixture.test.ts` replays it
through the handlers so it cannot drift. It records every spend action's preview and commit, and one valid grant with
the contract's four grant refusals. It is recorded from the plugin's synthetic two-alias runtime: no live Tavily account stands behind
it and every Tavily tool answers a synthetic result, so nothing in it is a live capture and no credit was spent, and its
`$comment` says so. Rebuild it with
`npm run fixtures`, and check that it needs no redaction with `npx plugin-kit record --check`. A real capture needs a
signed-in Tavily account; nobody has recorded one.

`test/conformance/synthetic-fixture.ts` provides the programmatic fixture through `createFixture(factory =
syntheticProviderFixture)`. It declares both aliases with synthetic credentials, positive plan inputs for all five
actions, a controlled mock backend with all five vendor tools, a deterministic permission answer, and exact expected
effects with complete before and after state for all five commit methods and all five raw MCP tools. The adapter
validates the server, account, tool and full vendor arguments before changing one per-account simulated charge ledger
or recording one effect, returns a deterministic synthetic result with provider-reported simulated credits, and keeps
attempts separate from applied effects. Newer-kit options, controlled MCP statuses and an uncertain focus are opt-in,
and the default fixture sets no options, status map, permissions or authority. The repository tests use the fixture
directly, through the public registration harness and on the real embedded host from the byte-checked packed entry; no
generic conformance worker is run from the repository tests because the pinned contract v0.8.3 worker has no MCP server
status shape and no mock MCP tool bridge for these routes. The generic `T1.accounts`, `T1.effect-*`, `T1.replay-safe`
and `T1.mcp-mutations` provider cases still require that shared host support. The plugin declares no cursor-bearing
source, so no cursor case is recorded.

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
