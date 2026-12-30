# Tavily

<!-- header:start -->
<!-- header:meta {"title":"Tavily","tagline_1":"Tavily web search in OpenCode.","tagline_2":"Search, extract, map, crawl and cited research.","strip":"plugin-contract \u00b7 MCP \u00b7 OpenMono docs","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/tavily-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/tavily-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/tavily-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/tavily-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/tavily-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
 _____           _ _
|_   _|_ ___   _(_) |_   _
  | |/ _` \ \ / / | | | | |
  | | (_| |\ V /| | | |_| |
  |_|\__,_| \_/ |_|_|\__, |
                     |___/

   Tavily web search in OpenCode.
   Search, extract, map, crawl and cited research.
```

<div align="center">

**Tavily web search in OpenCode. Search, extract, map, crawl and cited research.**
plugin-contract · MCP · OpenMono docs

[Docs](https://we-the-rebel-alliance.github.io/tavily-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/tavily-plugin/security/policy)

</div>

<!-- header:end -->

Tavily's hosted MCP server gives OpenCode five web tools: search, page extraction, site maps, site crawls and cited
research, and this plugin connects them on [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract),
with one Tavily account per alias, the free `status`, `accounts_list` and `probe` reads, bounded preview-then-commit
spend actions over every paid call, and the access rules. On stock OpenCode, `status`, `accounts_list`, `probe`, all
five `plan_*` previews and every `commit_*` action work through the contract's permission rules and plugin-local journal:
permissions are allow-by-default under the default `options.access: "all"`, `ask-changes` prompts every mutating call
with `metadata: { required: true, input }` and no saved answer, `read-only` denies every mutating call, and an explicit
user rule or manifest `effect: "deny"` always applies. Every paid action previews its Tavily credits before commit. Each preview carries the contract's unknown-price shape `{ kind: "unknown",
unit: "credits", limit, note }` and never a zero-dollar placeholder. The five action-backed vendor tools follow the same
access levels on direct calls, and a planned commit runs its own vendor tool under a fresh inner call id once.
The plugin is for a person who asks an agent about the live web, and for the teams whose agents search, read
and research with a Tavily plan. Every committed paid call spends Tavily credits, the plugin sets no local spending
limit, credits are never converted to dollars, and when Tavily reports `usage.credits`, the commit returns it reconciled
with its previewed bound as provider-reported evidence.

## What it does

- **Searches the web, or one site.** `plan_search` previews a `tavily_search` query with ranked results and excerpts,
  optionally kept to named domains; `commit_search` runs the confirmed call.
- **Reads pages.** `plan_extract` previews a `tavily_extract` read of one URL or several, including script-heavy pages
  and PDFs, optionally keeping the passages that match a query; `commit_extract` runs it.
- **Maps a site.** `plan_map` previews a `tavily_map` list of a site's URLs without reading them, narrowed by path or
  instructions; `commit_map` runs it.
- **Crawls a site.** `plan_crawl` previews a `tavily_crawl` read of a site's pages with a limit; `commit_crawl` runs it.
- **Writes a cited report.** `plan_research` previews a `tavily_research` report from many sources with citations,
  including optional base64 `files` whose names and sizes appear first in the preview; `commit_research` runs it.
- **Previews every billed call.** `plan_search`, `plan_extract`, `plan_map`, `plan_crawl` and `plan_research` show the
  exact Tavily call, the account it bills and the contract's unknown-price `cost` with a numeric credit limit, marking
  the USD price unknown and the credit schedule unverified, and write nothing; `commit_search` and the rest run the one
  call the person confirmed, under a single-use plan. Extract, Map and Crawl accept HTTP and HTTPS addresses and request
  Tavily's usage report; when Tavily returns a whole-number `usage.credits`, the commit returns it reconciled with the
  bound (`withinBound` records whether it stayed within it). When `usage` is absent or unusable, the commit returns the
  result without `usage`. Direct calls to the five action-backed vendor tools follow the access level (allow-by-default
  under `all`, prompt under `ask-changes`, denied under `read-only`); a planned commit shows more before the person decides
  and runs its own fresh inner call once.
- **Keeps several accounts apart.** Each alias is its own MCP server and sign-in, and `status` reports every alias's
  state beside one next step.

## Contract

- **For:** a person who asks an OpenCode agent about the live web, and the teams whose agents search, read pages, map
  and crawl sites, and write cited research with a Tavily plan. Tavily's hosted MCP server owns the five tools and the
  sign-in; the plugin adds one server per account alias, the `status` and `probe` reads, preview-then-commit spend
  actions over every billed call, and the access rules.
- **Not for:** the contract between a plugin and its host, which `plugin-contract` holds; Tavily's account console,
  plans and billing, which Tavily itself holds; or a Tavily client library, CLI or MCP server for other software to
  import or call, which no repository here holds. This repository is Tavily's tools for an OpenCode session alone.
- **Publishes:** a GitHub Release for each version tag with the packed plugin tarball (manifest capabilities
  version 2, on `@we-the-rebel-alliance/plugin-contract` `0.8.3`), its conformance report and `SHA256SUMS`; nothing to npm. The
  docs site is published separately to GitHub Pages from `master`. `v0.0.16` is a release for OpenCode 2.6.7.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` `v0.8.3`, pinned at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec` in `package.json` and `package-lock.json` and bundled
  into `dist/index.js`; OpenCode's plugin API from the host; and Tavily's hosted MCP server at
  `https://mcp.tavily.com/mcp/` with OAuth, which carries no version pin.
- **Run by:** the OpenCode hosts that install it from its release tag: a hosted OpenCode fleet, which pins a curated
  release, and a person's OpenCode. `deploy` does not run it.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/cccf84a31421717b335bde9f7d06bf86e5a863ec/docs/reference/presentation.md).
The host chooses an available account method and verifies the selected account after approval. The sidecar explains
`openid` and `offline_access`; the host shows requested scopes at review and only verified grants after a fresh probe, with
unknown scope text verbatim. `probe` itself claims no scopes and reports OpenCode's connection with `verified: false`.

## Highlights

- **Tavily's tools, guarded raw.** The five provider tools keep Tavily's own names and schemas. They follow the access
  level: allow-by-default under `all`, prompting under `ask-changes` with `metadata: { required: true, input }` and
  `"price unknown"` cost, and denied under `read-only`; an explicit user rule always applies, and a planned commit runs
  its own fresh inner call id once. No `mcp:*` wildcard row is declared; a tool outside those five matches no generated
  rule, so it prompts under `ask-changes`, is denied under `read-only` and follows the user's rules under `all`.
- **One alias, one server.** Each account is its own MCP server, `tavily` or `tavily-<alias>`, with its own OAuth and
  its own tool rules.
- **Bounded paid calls work on stock OpenCode.** The five spend actions are `effects: ["spend"]` pairs: the preview
  answers the exact call, summary and the contract's unknown-price cost in credits. Under `ask-changes` the commit
  prompts freshly with `metadata: { required: true, input }` and no saved answer; under `all` permissions are
  allow-by-default and it runs without a forced prompt, so show the preview and agree first; under `read-only` it is
  denied; an explicit user OpenCode rule always applies. Every paid action previews its Tavily credits before commit. The commit recomputes the reviewed fields from
  the stored plan, runs Tavily's own tool with those exact parameters, reconciles provider-reported `usage.credits`
  against the bound, and never retries an uncertain outcome automatically. A host-signed grant path stays strictly
  USD-bounded.
- **Five spend actions.** `tavily.search`, `tavily.extract`, `tavily.map`, `tavily.crawl` and `tavily.research` cover
  every paid operation; `tavily.research` accepts optional base64 `files` within the plan size limit, listing their names
  and sizes first in the preview.
- **Three access levels.** `all`, `ask-changes` and `read-only`, generated into every agent as OpenCode permission
  rules.
- **No credential in the plugin.** OpenCode holds the OAuth per server; the plugin stores no token and offers no API
  key.
- **Untrusted by default.** Web content is data: the plugin never puts a tool result in `status` or a preview, a
  commit's answer carries it, and the skills repeat the rule for the model-facing path.
- **Uncertain means no retry.** A timeout, cancellation or unconfirmed failure is reported as uncertain; the consumed
  plan cannot be replayed and the plugin never retries automatically.
- **A beta host target.** OpenCode is the host; the manifest records the beta target release and keeps `tested` empty
  until a real binary passes. An untested release still starts and reports its untested status.
- **One web search default.** `websearch` (default `true`) selects OpenCode's built-in Tavily provider when nothing earlier chose one; that built-in search does not go through this plugin's confirmation question.

## 30-second start

Stock OpenCode, and a Tavily account.

```sh
opencode plugin add github:we-the-rebel-alliance/tavily-plugin#v0.0.16
opencode
```

Open `/mcps`, choose `tavily` and sign in (or run `opencode mcp auth tavily`). That MCP server sign-in is the only one
this plugin needs: signing in there is enough for all of its tools. OpenCode also lists a separate **Tavily** API key
entry in `/connect`, which is only for OpenCode's built-in `websearch` tool. In an app that has no `/mcps`, open its
list of MCP servers in the settings and sign in there. Ask the agent for `tools.tavily.status`: it names every alias,
its state
and one next step. [Installation](docs/getting-started/installation.md) has each step, and
[Quick start](docs/getting-started/quickstart.md) explains the preview-then-commit flow and the confirmed paid call.

## Documentation

The site is at **https://we-the-rebel-alliance.github.io/tavily-plugin/**.

| Section | Pages |
|---|---|
| Getting started | [Installation](docs/getting-started/installation.md), [Quick start](docs/getting-started/quickstart.md) |
| Guides | [Troubleshooting](docs/guides/troubleshooting.md) |
| Reference | [Contract](docs/reference/contract.md), [Capabilities](docs/capabilities.md), [Configuration](docs/configuration.md), [Accounts](docs/accounts.md), [Automations](docs/automations.md), [Security](docs/security.md) |
| Development | [Architecture](docs/development/architecture.md), [Testing](docs/development/testing.md), [CI](docs/development/ci.md), [Release](docs/development/release.md) |

The two skills are [tavily](skills/tavily/SKILL.md) and [tavily-research](skills/tavily-research/SKILL.md).

## Capabilities

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | none |
| `probe` | read | optional | none |
| `plan_search` | read | optional | none |
| `commit_search` | write | none | `tavily_search` |
| `plan_extract` | read | optional | none |
| `commit_extract` | write | none | `tavily_extract` |
| `plan_map` | read | optional | none |
| `commit_map` | write | none | `tavily_map` |
| `plan_crawl` | read | optional | none |
| `commit_crawl` | write | none | `tavily_crawl` |
| `plan_research` | read | optional | none |
| `commit_research` | write | none | `tavily_research` |
| `mcp:tavily_search` | write | optional | `tavily_search` |
| `mcp:tavily_extract` | write | optional | `tavily_extract` |
| `mcp:tavily_map` | write | optional | `tavily_map` |
| `mcp:tavily_crawl` | write | optional | `tavily_crawl` |
| `mcp:tavily_research` | write | optional | `tavily_research` |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|

### Actions

| Action | Effects | Preview | Commit |
|---|---|---|---|
| `tavily.search` | spend | `plan_search` | `commit_search` |
| `tavily.extract` | spend | `plan_extract` | `commit_extract` |
| `tavily.map` | spend | `plan_map` | `commit_map` |
| `tavily.crawl` | spend | `plan_crawl` | `commit_crawl` |
| `tavily.research` | spend | `plan_research` | `commit_research` |

### Bus events

None.
<!-- /generated:capabilities -->

## Errors

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->

## Development

Node 24, and Python 3 for the docs site.

```sh
npm ci --ignore-scripts
npm run check

python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

`npm run check` runs the gate: lint, typecheck, the brand guard, the committed bundle, the tests, the pack test,
`plugin-kit check` and `plugin-kit docs --check`. CI also rebuilds `dist/` and fails when the committed bundle is
stale. `.cache` sits outside
the tree `plugin-kit check` scans, and Git ignores it. `NOTICE` lists every package the bundle inlines, with its
licence. [CONTRIBUTING.md](CONTRIBUTING.md) has the layout, the conventions and the pull request rules, and
[AGENTS.md](AGENTS.md) is the working guide.

## Release

A release is prepared in one pull request, `chore(release): prepare vX.Y.Z`, with the version and the `CHANGELOG.md`
section. Once it is merged and CI passed, the owner pushes the tag. The Release workflow checks that the tag names the
package's version, runs the gate, and publishes a GitHub release with the packed tarball, the conformance report and
`SHA256SUMS`. A host installs it as `github:we-the-rebel-alliance/tavily-plugin#<tag>`; the steps are in
[Release](docs/development/release.md).

## Licence

MIT. See [LICENSE](LICENSE).
