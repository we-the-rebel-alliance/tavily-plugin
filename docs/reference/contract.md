# Contract

What this repository is for, what it is not for, what it publishes, what it consumes and who runs it. The
[repository style](https://github.com/we-the-rebel-alliance/principles/blob/master/how-we-work/repository-style.md#the-contract)
asks every repository to state the same five lines; this page is the full version.

- **For:** a person who asks an OpenCode agent about the live web, and the teams whose agents search, read pages, map
  and crawl sites, and write cited research with a Tavily plan. Tavily's hosted MCP server owns the five provider tools
  and the sign-in; the plugin adds one MCP server per account alias, the `status` and `probe` reads, bounded
  preview-then-commit spend actions over every paid call, and the access rules. Direct calls to the five action-backed
  raw tools follow the access level (allow-by-default under `all`, prompt under `ask-changes`, denied under `read-only`); a
  planned commit shows more before the person decides and runs on plain OpenCode through the same permission rules. Every
  committed paid call spends Tavily credits; the
  preview exposes a structured numeric `maxCredits` bound with an unknown USD price and an unverified credit schedule,
  the plugin sets no local spending limit, credits are never converted to dollars, and when Tavily returns
  `usage.credits`, the commit returns it reconciled with the bound (`withinBound: false` when over bound) without
  claiming host-authoritative settlement.

- **Not for:** the contract between a plugin and its host, which
  [`plugin-contract`](https://github.com/we-the-rebel-alliance/plugin-contract) holds; Tavily's account console, plans
  and billing, which Tavily itself holds and no repository does; or a Tavily client library, CLI or MCP server for
  other software to import or call, which no repository here holds. This repository is Tavily's tools for an OpenCode
  session alone.

- **Publishes:** a GitHub Release for each version tag, holding:

  - the packed plugin tarball, whose manifest `capabilities.version` is 2 and which is built on `@we-the-rebel-alliance/plugin-contract` `0.8.3`;
  - `conformance.json`, the `@we-the-rebel-alliance/plugin-contract` `0.8.3` conformance report;
  - `SHA256SUMS`, the SHA-256 digest of each file in the release.

  Nothing is published to npm; a consumer installs the tarball or pins its tag, for example
  `github:we-the-rebel-alliance/tavily-plugin#v0.0.16`. The docs site is published separately to GitHub Pages from
  `master`, not as a release artefact.

- **Consumes:** from other repositories and the vendor:

  - [`@we-the-rebel-alliance/plugin-contract`](https://github.com/we-the-rebel-alliance/plugin-contract) `v0.8.3`, pinned at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec` (in `package.json` and `package-lock.json`). It is a development
    dependency; the contract modules the plugin uses are bundled into `dist/index.js`.
  - OpenCode's `@opencode/plugin` 2.6.7 host API, pinned exactly in `devDependencies`; the plugin is made
    for OpenCode 2.6.7, and `status` reports any other version as untested.
  - Tavily's hosted MCP server at `https://mcp.tavily.com/mcp/`, with OAuth, which carries no version pin.

- **Run by:** the OpenCode hosts that install it from its release tag: a hosted OpenCode fleet, which pins a curated
  release in its plugin set, and a person's OpenCode. `deploy` does not run it.

## The line in code

From `plugin-contract` it takes the manifest shape, the accounts module, the error table and the one `register` call,
all bundled at build time. From OpenCode it takes only the public `@opencode/plugin` 2.6.7 API. It imports no host or
app internals and has no runtime dependency.
