# Architecture

## Layers

| Layer | Files | Does |
|---|---|---|
| Entry | `src/index.ts` | `Plugin.define({ id, setup })`, the host gate, the accounts, the skills, the web search default and one `register` call |
| Accounts | `src/accounts.ts` | one Tavily MCP server per alias, through the contract's `accounts` module |
| Manifest | `src/manifest.ts` | reads `package.json` `capabilities` and checks it with the contract's validator |
| Handlers | `src/handlers/` | one handler per method: `status`, `probe`, and the five `plan_*`/`commit_*` pairs in `actions.ts` |
| Provider | `src/provider/` | the one Tavily MCP URL and server config, the live read of OpenCode's MCP server list (`client.ts`), and one Tavily tool run through OpenCode's executor (`src/provider/tools`) |
| Options | `src/options.ts` | the two plugin options, with the manifest's defaults |
| Skills | `src/skills.ts` | registers `skills/<name>/SKILL.md` with OpenCode |
| Web search | `src/websearch.ts` | selects OpenCode's built-in Tavily web search provider, when nothing earlier chose one |

The entry is deliberately thin. `register` from the contract wires doors 1 to 3: one agent tool per method in the
`tavily` namespace, the same tools in Code Mode, one RPC registration under `tavily`, the permission assertions and the
access rules inserted into every agent. This repository never calls `ctx.tool`, `ctx.rpc` or `ctx.permission` itself.

## The call path

1. OpenCode loads `dist/index.js` through the package's `./server` export and calls `setup(ctx)`.
2. `assertHost` starts on any OpenCode version; `status` reports a release other than `2.6.7` as untested. Only a missing
   host API refuses, naming it.
3. The plugin's options are checked, and the skills are read from the package.
4. `src/accounts.ts` adds one MCP server per alias through `ctx.mcp.transform`, named `tavily` or `tavily-<alias>`, at
   Tavily's URL, with its own OAuth and the configured `timeout.execution`.
5. `register` checks the handler table against `capabilities.methods`, resolves the accounts from the options, generates
   the access rules into every agent, and registers the tools and the one RPC id.
6. A plugin-method call resolves the account where it takes one (`probe` and every preview method), validates the input,
   asserts the method's operations, runs the handler, checks the answer and maps a failure to the contract's error table.
   Raw pass-through MCP tools follow the access level: allow-by-default under `all`, prompt under `ask-changes`, denied
   under `read-only`.
7. A `plan_*` call validates the parameters Tavily's own schema declares, computes the complete preview disclosure and
   structured cost with its numeric worst-case `maxCredits` bound, and mints the single-use `planId`. The preview cost
   marks the USD price per credit unknown and the credit schedule unverified because this repository records no pricing
   URL or date. A `commit_*` call runs on plain OpenCode through the contract's permission rules: allow-by-default
   under `all`, prompting freshly under `ask-changes` (`metadata: { required: true, input }`, no saved answer), denied
   under `read-only`. It takes only `planId`, recomputes the exact provider parameters and reviewed summary/cost from
   the stored plan, and runs Tavily's tool once through OpenCode's executor under `createMcpActionAllowance`. Extract, Map and Crawl always send `include_usage: true`. When
   Tavily returns a whole-number `usage.credits`, the commit returns it reconciled against `maxCredits`
   (`withinBound: false` when over bound) with `source: "provider-reported"` and `hostSettlement: "not-claimed"`; when
   `usage` is missing or unusable, the commit returns the result without `usage`. Definite refusals keep their own
   codes, and only an unknown outcome is `UNAVAILABLE`. A timeout or other uncertain outcome is never retried
   automatically and the consumed plan is not executable again.

## The provider

`src/provider/client.ts` is the only file that names Tavily. It holds one URL, `https://mcp.tavily.com/mcp/`, and two
reads of OpenCode's own MCP server list:

- `status` maps each alias's server state to the contract's signal (`connected`, `needs_auth`, `failed`, `disabled`,
  `pending`, or no entry) and redacts a failure's reason;
- `probe` answers the server entry's name as OpenCode's connection identity, `mcp:tavily-<alias>`.

`src/provider/tools` is the only file that runs one of Tavily's tools, and a confirmed commit handler calls it under
`createMcpActionAllowance`. It reads the alias's server state first, so a needed sign-in is `NEEDS_SIGN_IN` rather
than a tool OpenCode merely happens not to list, finds the tool's executor (`tavily_tavily_search`,
`tavily-work_tavily_search`), and runs it with the calling session's context. The real host re-checks the nested tool's
permission there; tests use a synthetic executor that performs the same evaluation instead of an unconditional fake. Its
failure is a contract refusal with one next step, never the vendor's own message, and an uncertain failure is reported
as uncertain without an automatic retry. The commit handler accepts `include_usage` only as true (or absent) for
Extract, Map and Crawl and normalises it to `include_usage: true`, then reads `usage.credits` from the returned result;
it never attributes a USD price to a credit or treats the provider report as authoritative billing settlement.

There is no network client: Tavily's server owns every call, and the plugin never talks to the provider itself. The
plugin keeps no cache and no credential. Each server config sets only the fields OpenCode 2.6.7's remote config
defines: `type`, `url`, `oauth` and `timeout.execution`. The server name (`tavily`, `tavily-work`, from the contract's
`accountName`) is what tells aliases apart; that config has no display-title field.

## OpenCode APIs

| API | Who calls it |
|---|---|
| `Plugin.define` | `src/index.ts` |
| `ctx.app.version` | `src/index.ts`, for the host gate and status |
| `ctx.mcp.transform` | `src/accounts.ts` |
| `ctx.mcp.list` | `status`, `probe` and every action commit |
| `ctx.tool.list` | every action commit, through `src/provider/tools` |
| `ctx.skill.transform` | `src/skills.ts` |
| `ctx.websearch.transform` | `src/websearch.ts` |
| `ctx.session.get`, `ctx.agent.get` | `register` only |
| `ctx.agent.transform`, `ctx.tool.transform`, `ctx.rpc.register`, `ctx.permission.assert` | `register` only |

## Build

`scripts/build.mjs` bundles `src/index.ts` into `dist/index.js` with esbuild. `@opencode/*` stays external, because
OpenCode provides it; the contract modules are bundled, so an install needs no build and no runtime dependency.
`dist/` is generated by `npm run bundle` and committed, so a git install ships the built entry; CI rebuilds it and fails
when the committed bundle is stale. The package ships `dist`, `skills`, `assets`, `README.md`, `LICENSE` and `NOTICE`;
`AGENTS.md`, `docs/`, `test/`, `scripts/` and `fixtures/` stay in the repository.
