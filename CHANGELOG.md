# Changelog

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
