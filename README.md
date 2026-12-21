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
with one Tavily account per alias, the `status` and `probe` reads, preview-then-commit spend actions over every billed
call, and the access rules. It is for a person who asks an agent about the live web, and for the teams whose agents
search, read and research with a Tavily plan. Every tool call spends Tavily credits, and the plugin sets no spending
limit.

## What it does

- **Searches the web, or one site.** `tavily_search` answers a query with ranked results and excerpts, and can keep to
  named domains.
- **Reads pages.** `tavily_extract` returns a page's content, including script-heavy pages and PDFs, for one URL or
  several, and can keep the passages that match a query.
- **Maps a site.** `tavily_map` lists a site's URLs without reading them, narrowed by path or instructions.
- **Crawls a site.** `tavily_crawl` reads a site's pages, with a limit on how many.
- **Writes a cited report.** `tavily_research` searches many sources and answers with citations, in minutes.
- **Previews every billed call.** `plan_search`, `plan_extract`, `plan_map`, `plan_crawl` and `plan_research` show the
  exact Tavily call, the account it bills and its credit cost, and write nothing; `commit_search` and the rest run the
  one call the person confirmed, under a single-use plan.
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
- **Publishes:** a GitHub Release for each `v<version>` tag with the packed plugin tarball (manifest capabilities
  version 1, on plugin-contract v0), its conformance report (plugin-contract v0) and `SHA256SUMS`; nothing to npm. The
  docs site is published separately to GitHub Pages from `master`.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` v0.10.0, pinned in `package-lock.json` at commit
  `2b82d278d07186852382fba26b51f974f3529466`; OpenCode's `@opencode/plugin` 2.6.4 host API, accepted from 2.4.5 to
  below 2.6.0; and Tavily's hosted MCP server at `https://mcp.tavily.com/mcp/` with OAuth, which carries no version
  pin.
- **Run by:** the OpenCode hosts that install it from its release tag: a hosted OpenCode fleet, which pins a curated
  release, and a person's OpenCode. `deploy` does not run it.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.10.0/docs/reference/presentation.md).
The host chooses an available account method and verifies the selected account after approval.

## Highlights

- **Tavily's tools, passed through.** The five tools keep Tavily's own names, schemas and updates; the plugin classifies
  them for access and neither wraps nor proxies them.
- **One alias, one server.** Each account is its own MCP server, `tavily` or `tavily-<alias>`, with its own OAuth and
  its own tool rules.
- **A billed call asks first.** Every Tavily tool is a `write` with `effect: "ask"`, so a call asks even at
  `access: "all"`, and `read-only` turns it off.
- **Five spend actions.** `tavily.search`, `tavily.extract`, `tavily.map`, `tavily.crawl` and `tavily.research` are
  `effect: "spend"` pairs: the preview answers the plan and its credit cost, and the commit runs Tavily's own tool with
  the parameters the person confirmed.
- **Three access levels.** `all`, `ask-changes` and `read-only`, generated into every agent as OpenCode permission
  rules.
- **No credential in the plugin.** OpenCode holds the OAuth per server; the plugin stores no token and offers no API
  key.
- **Untrusted by default.** Web content is data: the plugin never puts a tool result in `status` or a preview, a
  commit's answer carries it, and the skills repeat the rule for the model-facing path.
- **A tested host range.** `>=2.5.1 <2.7.0`, checked before anything registers, with `HOST_UNTESTED` outside it.
- **One web search default.** `websearch` selects OpenCode's built-in Tavily provider when nothing earlier chose one.

## 30-second start

OpenCode `>=2.5.1 <2.7.0`, and a Tavily account.

```sh
opencode plugin add github:we-the-rebel-alliance/tavily-plugin#v0.0.12
opencode
```

Run `/connect`, choose `tavily` and sign in. Ask the agent for `tools.tavily.status`: it names every alias, its state
and one next step. [Installation](docs/getting-started/installation.md) has each step, and
[Quick start](docs/getting-started/quickstart.md) runs the first search.

## Documentation

The site is at **https://we-the-rebel-alliance.github.io/tavily-plugin/**.

| Section | Pages |
|---|---|
| Getting started | [Installation](docs/getting-started/installation.md), [Quick start](docs/getting-started/quickstart.md) |
| Guides | [Troubleshooting](docs/guides/troubleshooting.md) |
| Reference | [Contract](docs/reference/contract.md), [Capabilities](docs/capabilities.md), [Configuration](docs/configuration.md), [Accounts](docs/accounts.md), [Automations](docs/automations.md), [Security](docs/security.md) |
| Development | [Architecture](docs/development/architecture.md), [Testing](docs/development/testing.md), [CI](docs/development/ci.md), [Release](docs/development/release.md) |

The two skills are [tavily](skills/tavily/SKILL.md) and [tavily-research](skills/tavily-research/SKILL.md).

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
`SHA256SUMS`. A host installs it as `github:we-the-rebel-alliance/tavily-plugin#v<version>`; the steps are in
[Release](docs/development/release.md).

## Licence

MIT. See [LICENSE](LICENSE).

## Capabilities

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | none |
| `probe` | read | optional | none |
| `plan_search` | read | optional | none |
| `commit_search` | write | optional | `tavily_search` |
| `plan_extract` | read | optional | none |
| `commit_extract` | write | optional | `tavily_extract` |
| `plan_map` | read | optional | none |
| `commit_map` | write | optional | `tavily_map` |
| `plan_crawl` | read | optional | none |
| `commit_crawl` | write | optional | `tavily_crawl` |
| `plan_research` | read | optional | none |
| `commit_research` | write | optional | `tavily_research` |
| `mcp:tavily_search` | write | optional | `tavily_search` |
| `mcp:tavily_extract` | write | optional | `tavily_extract` |
| `mcp:tavily_map` | write | optional | `tavily_map` |
| `mcp:tavily_crawl` | write | optional | `tavily_crawl` |
| `mcp:tavily_research` | write | optional | `tavily_research` |
| `mcp:*` | write | optional | none |

### Sources

| Source | Kind | Reads or output | Method | Cost |
|---|---|---|---|---|

### Actions

| Action | Effect | Preview | Commit |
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
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->
