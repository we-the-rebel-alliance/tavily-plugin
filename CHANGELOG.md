# Changelog

## [Unreleased]

A polish pass on the OpenCode 2.4.5 baseline: no method, schema or behaviour changes.

- **Code:** thirteen names nothing else read are no longer exported (`ServerStatus`, `ServerConfigInput` and
  `ConnectionOwner` in `src/provider/client.ts`, `SkillFile` in `src/skills.ts`, `WEBSEARCH_PROVIDER` in
  `src/websearch.ts`, and eight names in the test support), and `src/accounts.ts` uses the contract's own
  `AccountsContext` instead of its own copy of the type. `test/unit/exports.test.ts` holds the rule.
- **Docs:** the test tables in `docs/development/testing.md` and `AGENTS.md` name all nineteen test files, including
  `test/account-events.test.ts` and `test/unit/notice.test.ts`, which neither page named. The fixture comment no longer
  points at a `docs/conformance.md` no repository carries, `docs/development/architecture.md` and
  `docs/development/release.md` list `NOTICE` in what the tarball ships, and `CONTRIBUTING.md` names the lint step the
  gate runs first. `test/unit/docs.test.ts` holds the install tag, the host range, the tested release, the test tables
  and every page link to the manifest and the tree, and catches a page class the stylesheet does not style and a
  stylesheet rule no page uses.
- **Styles:** the stylesheet styles `.subtitle`, the class `docs/index.md` gives its one-line summary, and drops the tip
  admonition rule no page uses.

A greenfield sweep after it: dead surface and doc drift removed, and no method, schema or behaviour changes.

- **Code:** the `docs:check` script is gone, because `npm run check` already runs `plugin-kit docs --check` and nothing
  else called it. `scripts/check-brand.sh --help` prints its header alone, because its `sed` range ended on a comment the
  file does not carry and printed the whole script. The one en dash in `src/index.ts` is a plain `to`.
- **Docs:** the release sections of `README.md`, `CONTRIBUTING.md` and `docs/development/release.md` said the release
  workflow runs the whole gate; it runs `plugin-kit check` on the tagged tree, and `ci.yml` runs the gate.
  `docs/development/architecture.md` said `src/provider/client.ts` is the only file that names Tavily; it is the only
  file that names Tavily's endpoint.
- **Tests:** the comment in `test/bundle.test.ts` named a release bot that reads the bundle for a literal; no workflow
  does, so the test now says what it proves.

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
