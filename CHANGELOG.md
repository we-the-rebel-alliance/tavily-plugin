# Changelog

## [0.0.16] - 2026-12-30

- **Docs and skills:** removes stale `effect: "ask"` prose from the README, docs and skills so they describe the
  `plugin-contract` `0.8.3` allow-by-default rules under `options.access: "all"`; `ask-changes` prompts every mutating
  call, `read-only` denies mutating calls, explicit user rules always apply, and every paid action previews its Tavily
  credits before commit. All five actions remain covered in the skills.
- **README:** puts the ten canonical sections in order, with the generated capabilities and errors sections before
  Development.
- **Release:** bumps the package to `0.0.16`, updates the install tag in the README and docs, pins
  `reusable-plugin-ci.yml` at commit `b05dc2ef3d171ecce412b4bae157f82f879744ac`, and refreshes the bundle and fixture.

## [0.0.15] - 2026-12-30

- **Contract:** moves to `plugin-contract` `v0.8.3` (commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`) over `git+https://` and rebuilds `dist/index.js`.
- **Permissions:** adopts allow-by-default permissions under the default `options.access: "all"`; `ask-changes` prompts before every mutating method with `metadata: { required: true, input }` and no saved answer, `read-only` denies mutating methods, and manifest `effect: "deny"` and user OpenCode rules always apply. `methodRequiresAsk` is gone from the access module.
- **Sources and actions audit:** keeps `sources` empty because all five Tavily MCP tools spend credits per call and a source would need a metered `dailyLimit` without bypassing the preview/commit cost bound; all five capabilities remain covered by `tavily.search`, `tavily.extract`, `tavily.map`, `tavily.crawl` and `tavily.research` over the reviewed `mcp:` rows.
- **Docs and skills:** describe the allow-by-default access levels, update the contract pin and install tag to `v0.0.15`, and refresh the generated docs and fixture.

## 0.0.14 (2026-12-28)

- **OAuth redirects:** accepts `oauth.redirectUri` and `oauth.callbackPort` globally and per alias under `accounts.<alias>.oauth`, forwarding them to OpenCode's remote MCP config.
- **Contract:** moves to `plugin-contract` `v0.8.1` (commit `ac7885054679c116c4df5633dfd6a258063fd324`) over `git+https://` and rebuilds `dist/index.js`.

## 0.0.0-beta.4 (2026-12-28)

- **Contract:** moves to `plugin-contract` `v0.0.0-beta.7` (commit `3a916c63e9f3696ad9be5793f2ce54d6eda71444`) over `git+https://` and rebuilds `dist/index.js`.

## 0.0.0-beta.3 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- **Tests:** adds coverage confirming unknown vendor tools ask freshly on every call, over-limit inputs are refused without reaching the provider, and returned search/research sources match the service response.
- **Release workflow:** updates the pinned `reusable-plugin-release.yml` commit.

## 0.0.0-beta.2 (2026-12-27)

- Sign-in instructions name `/mcps` and `opencode mcp auth`, and clarify that `/connect`'s **Tavily** API key entry is
  only for OpenCode's built-in `websearch` tool.
- `status` reports a server that is still connecting as `error` with next step `Ask again in a few seconds.`, and
  `needs_auth` states `<server> needs a sign-in.` for both first-time and lapsed sign-ins.

## 0.0.0-beta.1 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- **Storage of previews:** the content of a preview is deleted from the local file when its commit ends, or at the next
  preview or start after its 15 minutes if nobody commits it. The answer of a successful commit stays for at least seven
  days, so a repeated commit gets the same answer and nothing runs twice.

## 0.0.0-beta (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.
- **OpenCode 2.6.7 baseline:** the beta host target, `@opencode/plugin` and `@opencode/sdk` pins, documentation,
  skills, tests and fixture target OpenCode `2.6.7`, with `tested` still empty pending stock binary proof.
- **Metering reconciliation:** every `plan_*` preview cost is a structured object with a numeric `maxCredits` bound, an
  unknown USD price per credit (`usdPerCredit: null`) and unverified credit-schedule provenance (no recorded URL or
  date); credits are never converted to dollars. Extract, Map and Crawl always request `include_usage: true` and refuse
  `include_usage: false`. When Tavily returns a whole-number `usage.credits`, the commit returns `usage` marked
  `source: "provider-reported"` and `hostSettlement: "not-claimed"` (`withinBound: false` when over bound); when `usage`
  is missing or unusable, the commit returns the result without `usage`. The plugin sets no local spending limit.
- **v2 beta (`0.0.0-beta`):** the manifest uses `capabilities.version: 2`, and each of the five spend actions declares
  `effects: ["spend"]` with `reversible: false`; each commit method declares `effect: "ask"` so a spend confirms even
  at `access: "all"`.
- **Direct raw tools and bounded actions:** the five action-backed raw MCP rows declare `effect: "ask"`, ask every time
  on direct calls with required metadata and `"price unknown"` cost, and are refused under `read-only`. No `mcp:*`
  wildcard row is declared. Each `commit_*` runs on plain OpenCode after the person's confirmation, asks once in total,
  recomputes the reviewed input, cost, parties and summary from the stored plan, and runs its own fresh inner call once
  through `createMcpActionAllowance`. Definite refusals keep their own codes, and only an unknown outcome is
  `UNAVAILABLE`.
- **HTTP pages and research files:** `plan_extract`, `plan_map` and `plan_crawl` accept both `http://` and `https://`
  addresses. `plan_research` accepts optional base64 `files` (up to 5 files within the 32,000-byte plan budget), listing
  their names and decoded byte sizes first in the preview.
- **Uncertain calls:** timeouts, cancellation and unconfirmed failures are reported as uncertain, never retried
  automatically, and the consumed plan cannot be replayed (`PLAN_USED`).
- **Connection display:** `presentation.v1.json` explains the two OAuth scope names OpenCode sees advertised, `openid`
  and `offline_access`; `probe` still claims no scopes and reports OpenCode's connection as unverified.
- **Tests:** synthetic metered calls, optional and over-bound `usage.credits`, HTTP addresses, research `files`, raw
  tool ask and `read-only` deny behavior, single-ask commits, exact post-preview review matching, no retry on uncertain
  outcomes, truthful account scopes, and skill examples against the manifest.
- **Contract pin:** `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta, commit `06404083bb6a9f201e05c95410afefcbee0ca570`.

## 0.0.13 (2026-12-21)

### Five preview-then-commit spend actions

- **`tavily.search`, `tavily.extract`, `tavily.map`, `tavily.crawl` and `tavily.research`** are `effect: "spend"`
  actions, each a `plan_*` method and a `commit_*` method over one of Tavily's own MCP tools.
- A preview writes nothing and calls neither Tavily nor its MCP server. It validates the parameters Tavily's live schema
  declares, and answers the exact call, the account whose credits it spends, what changes and the credit cost; the
  contract mints the single-use `planId`.
- A commit takes only `{ planId }`, revalidates the stored plan in full (method, account, tool, trust mark, parameters,
  parties, sentences and cost), and runs Tavily's tool through OpenCode's executor, so the session's rules still apply.
  A plan another action answered, another alias made, or whose parameters changed is `PLAN_INVALID` before anything
  spends.
- Tavily's own failure inside a successful result, such as an object with `error` and `status`, is refused as the failure
  it is, never answered as data.
- `status`, `accounts_list`, `probe` and every `mcp:*` row are unchanged; no pass-through tool is wrapped or denied.
- `src/provider/tools.ts` runs one Tavily tool through the host, `src/handlers/actions.ts` holds the five pairs, and
  `test/actions.test.ts` proves the previews, the commits, the single-use planId, the cross-account refusal, the
  500-character `changes` bound and the grant-fenced `act` path. The fixture records every preview and commit, and one
  valid grant with the contract's four refusals.

## 0.0.12 (2026-12-20)

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## 0.0.11 (2026-12-19)

- **OpenCode 2.6.4 and contract pin (`v0.9.0`):** upgrades `@opencode/plugin` and `@opencode/sdk` to `2.6.4`, sets `host.opencode` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4", "2.5.1"]`), and pins `@we-the-rebel-alliance/plugin-contract` (`plugin-contract` v0.9.0) at commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a` over `git+https://`.

## 0.0.10 (2026-12-14)

The OpenCode 2.5.1 baseline on plugin-contract v0.6.0, with the v0.5.0 telemetry work it includes: no method, schema or
behaviour changes.

- **Host:** tested on OpenCode 2.5.1, inside the manifest's `>=2.4.5 <2.6.0` range, which keeps the one-release 2.4.5
  floor. The dev dependencies `@opencode/plugin` and `@opencode/sdk` pin 2.5.1, and the host tests boot that release.
- **Multi-account reconciliation & contract v0.8.0:** updates the contract pin to `v0.8.0`
  (`97fdf34a7deb0aebacf364b94174312a9ed41eff`), adds `accounts_list` (`accounts: "none"`) returning every configured
  alias with its server, label and `active` state without mutating active credentials, and adds per-alias `revoke`
  cleanup on disconnect.
- **Contract pin:** `plugin-contract` moves to `v0.6.0`, commit `b3af392c48abf670a85706b13230af0db119d63e`, over
  `git+https://`, passing `{ telemetry: { version } }` to `register(...)`. `dist/index.js`, `NOTICE`,
  `fixtures/conformance.json` and the generated docs are rebuilt against it.
- **Telemetry:** `status` gives the account recorder the call's W3C trace, so `account.*@1` events continue
  `call.traceparent` and `call.tracestate` instead of starting a fresh trace. `test/account-events.test.ts` holds it.
- **Repository standards:** Decision 0058. `LICENSE` names `we-the-rebel-alliance` as the copyright holder, `AGENTS.md`
  fits the 120-line budget with the organisation baseline block, the README carries the managed header and taglines, and
  the forked `test/unit/repository.test.ts` gives way to the organisation's checker.
- **CI:** `ci.yml` calls `reusable-plugin-ci.yml` at `master` with `opencode-version: "2.5.1"`, adds the `repo-check` job
  over `reusable-repository-check.yml` at `master`, and needs both in `ci`; `release.yml` pins
  `reusable-plugin-release.yml` at `df619fa03ec7fcd69cf0c415170edc204c6418b9`.
- **Code:** thirteen names nothing else read are no longer exported (`ServerStatus`, `ServerConfigInput` and
  `ConnectionOwner` in `src/provider/client.ts`, `SkillFile` in `src/skills.ts`, `WEBSEARCH_PROVIDER` in
  `src/websearch.ts`, and eight names in the test support), and `src/accounts.ts` uses the contract's own
  `AccountsContext` instead of its own copy of the type. `test/unit/exports.test.ts` holds the rule.
- **Docs:** the test tables in `docs/development/testing.md` and `AGENTS.md` name every test file, the fixture comment no
  longer points at a `docs/conformance.md` no repository carries, `docs/development/architecture.md` and
  `docs/development/release.md` list `NOTICE` in what the tarball ships, and `CONTRIBUTING.md` names the lint step the
  gate runs first. `test/unit/docs.test.ts` holds the install tag, the host range, the tested release, the test tables
  and every page link to the manifest and the tree, and catches a page class the stylesheet does not style and a
  stylesheet rule no page uses.
- **Styles:** the stylesheet styles `.subtitle`, the class `docs/index.md` gives its one-line summary, and drops the tip
  admonition rule no page uses.
- The install pins in the README and the docs move to `v0.0.10`.

## [0.0.9] - 2026-12-08

The OpenCode 2.4.5 baseline: the host API, the contract and the reusable workflows move up together, and no method,
schema or behaviour changes.

- Host: tested on OpenCode 2.4.5, inside the unchanged `>=2.4.1 <2.5.0` range. The dev dependencies
  `@opencode/plugin` and `@opencode/sdk` pin 2.4.5, the lockfile resolves `@opencode/client` 2.4.5 beside them, and
  the host tests boot that release.
- Contract: pinned to `plugin-contract` v0.4.3, commit `a1c2ddc6f4337d061285081cb70a884ce8891f90`, over
  `git+https://`. `dist/index.js`, `NOTICE`, `fixtures/conformance.json` and the generated docs are rebuilt against
  it; the manifest stays as it was apart from `host.tested`.
- CI: the reusable `ci` and `release` workflows of `we-the-rebel-alliance/.github` are pinned at commit
  `9845d9676dc7424f09171cec82ebefa97e77b88a`, which installs 2.4.5 in the smoke test. `ci.yml` and `docs.yml` set
  `NODE_EXTRA_CA_CERTS` to the runner's CA bundle for their own jobs, so a Node step that fetches over TLS no longer
  fails with a chain error.
- The install pins in the README and the docs move to `v0.0.9`.

## [0.0.8] - 2026-12-07

The first release above the `v0.0.0` wave, cut from the merged wave work.

- The package resets to `0.0.8`, so the release tag sits above the `v0.0.7` line while the wave work, which landed on
  `0.0.0`, publishes for the first time.
- Contract: pinned to `plugin-contract` v0.4.1, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, over
  `git+https://`. This is the wave release that attaches the Standard Schema validator to an RPC method's output
  schema, keeps the sign-in page brand free, and writes `none` instead of a dash in generated tables.
- A tools-only connector: Tavily's hosted MCP server owns the five tools (`tavily_search`, `tavily_extract`,
  `tavily_map`, `tavily_crawl`, `tavily_research`) and the OAuth sign-in. The plugin adds one MCP server per account
  alias, `status` through `statusAnswer`, `probe`, and the contract's access rules.
- `capabilities`: the Tavily vendor and icons, host `>=2.4.1 <2.5.0` tested on 2.4.1, `accounts.via: "mcp"` with an
  empty profile per alias, and the five `mcp:` tools classified `write` with `effect: "ask"` beside `mcp:*`.
- No actions: the vendor owns every write-capable tool, so the contract's section 6 declares `actions` empty.
- Options: `access`, `accounts`, `allowUntestedHost`, `websearch` and `executionTimeoutMs`.
- The docs site keeps Inter 4.1 for text and OpenMono 1.001 for code in `docs/fonts/`, pinned by SHA-256 with their
  licences and attributions; `theme.font: false` means no page asks another host for a font.
- CI calls the organisation's reusable plugin CI on `boxd-public`, with a local pack job, a brand job and a required
  `ci` gate. Releases call the reusable plugin release at the reviewed commit, which writes bare-filename
  `SHA256SUMS`; nothing publishes to npm.
- Docs, two skills, generated doc sections, a synthetic two-alias conformance fixture, unit and host tests and a pack
  test. `NOTICE` lists every package inlined into the bundle with its verbatim licence, checked against the esbuild
  metafile.

## 0.0.0 (2026-12-06)

The first release of Tavily for OpenCode, on the v0 plugin-contract wave.

- A tools-only connector on plugin-contract v0.4.1: Tavily's hosted MCP server owns the five tools
  (`tavily_search`, `tavily_extract`, `tavily_map`, `tavily_crawl`, `tavily_research`) and the OAuth sign-in. The
  plugin adds one MCP server per account alias, `status` through `statusAnswer`, `probe`, and the contract's access
  rules.
- `capabilities`: the Tavily vendor and icons, host `>=2.4.1 <2.5.0` tested on 2.4.1, `accounts.via: "mcp"` with an
  empty profile per alias, and the methods table with the five `mcp:` tools classified `write` with `effect: "ask"`
  beside `mcp:*`.
- No actions: the vendor owns every write-capable tool, so the contract's §6 declares `actions` empty. `status` and
  `probe` are the plugin's only methods of its own.
- Options: `access`, `accounts`, `allowUntestedHost`, `websearch` (selects OpenCode's built-in Tavily provider when
  nothing earlier chose one) and `executionTimeoutMs` (the MCP server's `timeout.execution`).
- The docs site keeps Inter 4.1 for text and OpenMono 1.001 for code in `docs/fonts/`, pinned by SHA-256 with their
  licences and attributions. `theme.font: false` means no page asks another host for a font.
- The contract pin moves to `plugin-contract` v0.4.1, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, with the
  Standard Schema marker on RPC output schemas, the brand-free sign-in page and the generated `none` cells.
  `package.json`, the lockfile and the contract pages name the tag and commit. The manifest is unchanged: the plugin
  declares no action, so it needs no new action field.
- CI calls the organisation's reusable plugin CI on `boxd-public`, with a local pack job and a required `ci` gate.
  Releases call the reusable plugin release, pinned to the reviewed commit, which writes bare-filename `SHA256SUMS`;
  nothing publishes to npm.
- Docs, two skills, generated doc sections, a synthetic two-alias conformance fixture, unit and host tests and a pack
  test.
- `NOTICE` lists every package inlined into the bundle with its verbatim licence, and a test checks it against an
  esbuild metafile.
