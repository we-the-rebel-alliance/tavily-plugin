# Installation

## Requirements

- OpenCode `2.6.7`. Another version still starts, and `status` reports it as untested.
- A Tavily account with credits. Tavily's plan sets the spending limit. The plugin sets no local limit and never converts
  credits to dollars.
- Node 24 only for a checkout; a release install needs no build.

## Install a release

```sh
opencode plugin add github:we-the-rebel-alliance/tavily-plugin#v0.0.16
```

`v0.0.16` is a release for OpenCode 2.6.7. A Git install does not update by itself: remove the exact tag you
installed and add the next one. Start a new OpenCode session after the install.

The plugin is made for OpenCode `2.6.7`; another version still starts and `status` reports it as untested. Only a
missing host API refuses, naming it. `tested` stays empty until stock binary proof is recorded.

## Sign in

The plugin registers one Tavily MCP server per account alias: `tavily` for `default`, and `tavily-<alias>` for another.
OpenCode holds each server's OAuth, so the plugin never sees a token.

1. In OpenCode, run `/mcps`, choose `tavily`, and press Enter to sign in (or run `opencode mcp auth tavily`). That MCP
   server sign-in is enough for all of this plugin's tools. The separate **Tavily** API key entry in `/connect` is only
   for OpenCode's built-in `websearch` tool.
2. Sign in to Tavily and approve the connection. Tavily's OAuth metadata advertises `openid offline_access`, so OpenCode
   can refresh the sign-in later without the person present. The plugin controls no OAuth scope request and cannot
   verify a grant; the host's connection screen explains those two scope names, shows requested scopes at review, and
   shows only scopes a fresh probe confirms as granted after connection.
3. Start a new session.

Repeat for each alias you configured: run `/mcps`, choose that alias's server (`tavily-work` for `work`), and press
Enter to sign in, or run `opencode mcp auth tavily-work`.

## First check

Ask the agent to call `tools.tavily.status`. It reports the plugin and OpenCode versions, one entry for each alias with
`ready`, `needs_sign_in` or `error`, and one next step. `tools.tavily.probe` confirms one alias and reports OpenCode's
connection identity for it, without reading any web content. Direct calls to the five action-backed raw Tavily tools
follow the access level: allowed by default under `all`, prompting under `ask-changes`, denied under `read-only`; paid
`plan_*`/`commit_*` calls work on plain OpenCode through the same permission rules. `plan_research` accepts optional
small base64 `files`, listing their names and sizes first in the preview.

## From a checkout

To work on the plugin, or to run it before a release:

```sh
git clone https://github.com/we-the-rebel-alliance/tavily-plugin
cd tavily-plugin
npm ci --ignore-scripts
npm run check
```

Then add the checkout's commit as a plugin:

```sh
opencode plugin add "github:we-the-rebel-alliance/tavily-plugin#<commit>"
```

## What the install carries

`npm pack` ships `package.json`, `dist/index.js`, the two skills, the icons, `README.md`, `LICENSE` and `NOTICE`.
`NOTICE` carries the licence of every package inlined into the bundle, so an install builds nothing and needs no
package from npm.

## Next

[Quick start](quickstart.md) runs the first search. [Accounts](../accounts.md) adds a second alias, and
[Configuration](../configuration.md) sets every option.
