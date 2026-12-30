# Tavily plugin

<p class="subtitle">
Tavily's web tools in OpenCode: search, page reading, site maps, crawls and cited research, one account per alias.
</p>

Tavily's hosted MCP server gives OpenCode five web tools, and this plugin connects them on
[plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract). It registers one MCP server per account
alias, so a person can keep a work Tavily account and a personal one apart. It adds free reads of its own (`status`
reports every alias and one next step, `probe` reports the owner of one alias and `accounts_list` lists configured
aliases) and five typed spend actions (`tavily.search`, `tavily.extract`, `tavily.map`, `tavily.crawl` and
`tavily.research`), each previewed with its Tavily credit cost and a structured numeric `maxCredits` bound, and committed
on plain OpenCode through the contract's permission rules: allow-by-default under `options.access: "all"`, prompting
under `ask-changes` and denied under `read-only`.
It has no sources and no bus events.

It is for a person who asks an agent about the live web, and for the teams whose agents search, read and research with a
Tavily plan. Tavily's server owns the tools and the sign-in; OpenCode holds the OAuth. Direct calls to the five
action-backed raw tools follow the access level: allowed by default under `all`, prompting with required metadata under
`ask-changes`, and denied under `read-only`; an explicit user OpenCode rule always applies. A planned commit shows more before
the person decides and runs its own inner call once. The plugin sets no local spending limit and cannot
read the balance. Credits are never converted to dollars, no USD price per credit is recorded, and the credit schedule
is unverified. When Tavily reports `usage.credits`, the commit returns it reconciled with the previewed bound
(`withinBound: false` when over bound) as provider-reported evidence, not host-authoritative settlement; when `usage` is
missing or unusable, the result is returned without `usage`.

## How it fits together

```mermaid
flowchart LR
  Agent["OpenCode agent or host app"] --> Plugin["Tavily plugin"]
  Plugin -->|"status, probe"| Host["OpenCode's MCP server list"]
  Plugin -->|"one MCP server per alias"| Tavily["Tavily's hosted MCP server"]
  Tavily --> Web["The web"]
```

OpenCode loads the plugin, the plugin adds a server named `tavily` or `tavily-<alias>` with its own OAuth, and direct
calls to the five action-backed raw Tavily tools follow the access level (allow-by-default under `all`, prompt under
`ask-changes`, denied under `read-only`). A paid commit runs the provider tool once through its inner allowance; the
plugin holds no credential and makes no network call itself.

## Where to start

| Goal | Page |
|---|---|
| Install the plugin and sign in | [Installation](getting-started/installation.md) |
| Understand what prompts before it spends | [Quick start](getting-started/quickstart.md) |
| Keep a work and a personal account apart | [Accounts](accounts.md) |
| Set every option | [Configuration](configuration.md) |
| Read each method and its class | [Capabilities](capabilities.md) |
| Schedule a search | [Automations](automations.md) |
| Know what leaves the machine and what it costs | [Security](security.md) |
| When a call fails | [Troubleshooting](guides/troubleshooting.md) |
| Work on the plugin | [Architecture](development/architecture.md) |

## Requirements

- OpenCode `2.6.7`. Another version still starts, and `status` reports it as untested.
- A Tavily account with credits. Tavily's plan sets the spending limit; the plugin sets none.
- Node 24 to build the plugin. An install needs no build, because `dist/index.js` is committed.

## What it is not

- **Not a search engine of its own.** Tavily's server answers every call and bills it. The plugin adds no index and no
  cache.
- **Not a second account.** It stores no API key and reads no environment variable. OpenCode holds each alias's OAuth.
- **Not a writer of any other kind.** It has no source and no bus event, so it creates no cursor and no feed. Its five
  spend actions change nothing a source could show: each one runs a Tavily call whose only effect is the credits it
  spends, and each is previewed before it is committed.
