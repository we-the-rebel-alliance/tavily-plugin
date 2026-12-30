# Troubleshooting

## `status` says `needs_sign_in` for an alias

Open `/mcps`, choose that alias's MCP server (`tavily`, or `tavily-<alias>`) and sign in (or run
`opencode mcp auth <server>`), then read `status` again. Each alias has its own OAuth session.

## `status` says `error` for an alias

Read its `reason`:

| Reason | Means |
|---|---|
| `the server is disabled` | the server did not load: restart OpenCode, and check that the plugin is installed and enabled |
| `OpenCode lists no such server` | the plugin's server config did not reach OpenCode: restart OpenCode and read `status` again |
| the host's own reason, redacted | a `failed` server: sign in again, and read `status` if it keeps failing |

A reason is redacted and cut to 160 characters. It never carries a token, a URL query string or a credential.

## `status.nextStep` names a problem

Quote it whole; it is the one fix. A registration problem means the MCP server could not be added. An unreadable server
list means OpenCode could not answer, so nothing is known.

## The Tavily tools are absent or refused

Check that OpenCode is 2.6.7, that the plugin is installed, and that the alias's server is signed in. `status` and
`probe` work as reads. Raw pass-through Tavily tools (`tavily_tavily_search` and the other provider tool names) follow
the access level: allowed by default under `options.access: "all"`, prompting with required metadata under
`ask-changes`, and denied under `read-only`; an explicit user OpenCode rule always applies. A Tavily tool outside the
five reviewed rows matches no generated rule, so it prompts under `ask-changes`, is denied under `read-only` and follows
the user's rules under `all` until a release reviews it.

The five paid `plan_*`/`commit_*` pairs work on plain OpenCode through the contract's permission rules: allow-by-default
under `all`, prompting freshly under `ask-changes` (`metadata: { required: true, input }`, no saved answer), and denied
under `read-only`; every paid action previews its Tavily credits before commit. Direct calls to the five action-backed raw tools follow the same levels; a planned commit shows more
before the person decides and runs its inner call once.

## A call is refused

| Code | Means and next step |
|---|---|
| `ACCOUNT_REQUIRED` | a `plan_*` method was called with two aliases and no account: pass `account` |
| `ACCOUNT_UNKNOWN` | a `plan_*` method, or `probe`, named an alias the plugin does not serve: use one the options declare |
| `PERMISSION_DENIED` | the access level, a manifest `effect: "deny"`, a user rule or a declined ask refuses the call: under `read-only` every commit and raw write is off |
| `INPUT_INVALID` | the tool's own schema was not met: Tavily's parameters are the contract; `include_usage: false` is refused because paid Extract, Map and Crawl request the credit usage report, and oversized research `files` exceed the 32,000-byte plan budget |
| `PLAN_INVALID` | the `planId` is unknown, expired, belongs to another action or alias, or its reviewed input, cost, parties or summary changed: plan the call again |
| `PLAN_USED` | the `planId` is in flight, already committed, or failed after starting: never retry it automatically; after an uncertain failure check usage and status before a new plan |
| `GRANT_INVALID` | a host-signed commit grant is missing, expired, for another action or account, or already spent: preview again and use the fresh `planId` |
| `UNAVAILABLE` | the host could not answer, lacks a required API (named in the message), or a call ended without confirming whether it ran: do not retry automatically; read `status` and check Tavily usage first |
| `HOST_UNTESTED` | legacy code; an untested OpenCode version now starts and `status` reports it as untested, and only a missing host API refuses |
| `OPTIONS_INVALID` | an option is outside its schema: setup stopped before anything registered |

Direct raw pass-through Tavily tools follow the access level and take no `account` field. `ACCOUNT_REQUIRED` and
`ACCOUNT_UNKNOWN` come from `probe` and the five `plan_*` methods, which take an account; a `commit_*` method takes
only `{ planId }`, and a commit that carries an `account` field is refused, because the plan already names the account.

## A call costs more than expected

Read [Security](../security.md#spending) for the unverified per-tool credit schedule. A search is 1 credit at `basic`
and 2 at `advanced`; a crawl pays for the map that found its pages and for every page it reads. The preview's
structured `cost.maxCredits` is the numeric bound to check. No USD price per credit is recorded here, and the credit
schedule has no recorded Tavily pricing URL or date, so confirm it against Tavily's current pricing before live use.
Set `limit` on a map or a crawl, and prefer OpenCode's free `webfetch` for a URL you already have. The plugin sets no
local spending limit and cannot read the balance.

## Usage could not be reconciled

Every paid commit reads Tavily's provider-reported `usage.credits` and compares it with the previewed `maxCredits`
bound. Extract, Map and Crawl always request `include_usage: true`; an explicit `include_usage: false` is
`INPUT_INVALID`. Above-bound usage is returned with `withinBound: false`; when usage is missing or unusable, the result
is returned without `usage`, although credits may have been spent. The consumed plan is not executable again, and the plugin
never retries automatically. Check Tavily usage for that account and read `status` before planning a new call. The
reported `usage` in a successful commit is provider-reported reconciliation with `hostSettlement: "not-claimed"`, not
host-authoritative billing settlement.

## The documentation site does not build

Build it as CI does, from the repository root:

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

`--strict` fails on a warning: a page the `nav` does not name, or a link that resolves nowhere.
