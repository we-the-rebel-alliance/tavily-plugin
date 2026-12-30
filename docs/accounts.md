# Accounts

Several aliases at once, each signed in separately.

<!-- generated:accounts -->
Accounts are held by the **mcp** mechanism: the vendor's MCP server holds them.

| Field | Type | Required |
|---|---|---|
| `oauth` | object | no |
<!-- /generated:accounts -->

## Sign in per alias

The mechanism is `mcp`: Tavily's hosted MCP server holds the credential, and OpenCode keys OAuth per server.

| Alias | MCP server |
|---|---|
| `default` | `tavily` |
| `work` | `tavily-work` |
| `personal` | `tavily-personal` |

Sign in to each MCP server in `/mcps` (choose `tavily` or `tavily-<alias>` and press Enter), or run
`opencode mcp auth <server>`. That MCP server sign-in is enough for this plugin; OpenCode's separate **Tavily** API key
entry in `/connect` is only for OpenCode's built-in `websearch` tool. Each server has its own
OAuth session, so two aliases are two independent sign-ins. OpenCode asks Tavily's OAuth server, whose metadata
advertises `openid offline_access`, so a sign-in can be refreshed. The plugin never sees the token, stores none, and
offers no API key option.

The plugin does not control the OAuth request and cannot verify what Tavily grants. Its presentation sidecar explains
only those two known scope names (`openid` for identity and `offline_access` for refresh); the host shows the scopes it
requested at review, and only the scopes a fresh probe confirms after connection. A missing scope is limited access, not
a successful grant, and an unknown scope name stays visible verbatim.

For remote or hosted OpenCode instances, set `oauth.redirectUri` (with `oauth.callbackPort` for `https:` redirects)
globally or per alias under `accounts.<alias>.oauth`. These are redirect settings only, not credentials.

The plugin owns the servers it names. The contract's accounts module sets each alias's config under its name, so a
server you already configured as `tavily` or `tavily-<alias>` is replaced by the plugin's config. Use another name for
a server of your own.

## Picking an account

`status` takes no account. Direct calls to the five action-backed raw Tavily tools (`tavily-work_tavily_search` and the
other four) follow the access level: allowed by default under `all`, asking with required metadata and `"price unknown"`
cost under `ask-changes`, and refused under `read-only`; a user OpenCode rule always applies. Prefer the bounded
`plan_*`/`commit_*` pairs, which show more before the person decides and run on plain OpenCode through the same
permission rules.

`probe` and each of the five `plan_*` methods take `account`: pass `account: "<alias>"` to read that alias's OpenCode
connection or to preview a call whose credits it would spend. With two aliases and none,
they are refused with `ACCOUNT_REQUIRED`, whose next step lists the aliases; an alias the plugin does not serve is
`ACCOUNT_UNKNOWN`. The preview names the account whose credits it would spend, who it reaches and its structured
`maxCredits` bound, with the USD price marked unknown and the credit schedule unverified. A `commit_*` method takes
only `{ planId }`, so its account is the plan's own, resolved by the register from the alias the preview recorded; a
commit that carries an `account` field is refused, because the plan already names the account. A plan made for one
alias is `PLAN_INVALID` under another, and a commit refused that way never reaches Tavily. Every commit reconciles
provider-reported `usage.credits` with its previewed bound; that is not host-authoritative billing settlement.

## Status and account listing

`status` lists every alias in the order the options name them, with `ready`, `needs_sign_in` or `error`, from
OpenCode's own MCP server state. `status`, `accounts_list` and `probe` are genuinely uncharged reads: they make no
provider call and carry no cost field.

| OpenCode reports | `status` says |
|---|---|
| `connected` | `ready` |
| `needs_auth` | `needs_sign_in` |
| `failed` | `error`, with the host's reason redacted and cut to 160 characters |
| `disabled` | `error`, "the server is disabled" |
| `pending` | `error`, "the server is still connecting" |
| no entry under the server's name | `error`, "OpenCode lists no such server" |

The plugin's own state is `error` when the plugin has a problem of its own, such as a server it could not register or an
agent list it could not read; else `needs_sign_in` when an alias does; else `error` while a server is still connecting;
else `ready`. Any other `error` of an alias stays on that alias in `accounts[]`. `nextStep` is the first plugin problem,
where to sign in, `Ask again in a few seconds.`, or null.

`accounts_list` takes no account and returns every configured alias with its server, non-secret label and `active` state
without mutating active credentials. Disconnecting or revoking one alias cleans up only that alias without affecting
other aliases.

## Events

The plugin writes one local event when an alias's state changes: `account.signed_in@1`, `account.signed_out@1` or
`account.needs_sign_in@1`, into its JSON Lines log. Each event continues the `status` call's W3C trace through
`traceparent` and `tracestate`, so one request's account changes sit in one trace. An alias that has not changed writes
nothing, and no event carries a token, a profile or a credential.

## Probe

`probe` answers the account and its owner:

```json
{
  "account": "work",
  "owner": { "id": "mcp:tavily-work", "label": "Tavily (work)", "verified": false },
  "trust": "untrusted"
}
```

That owner is **OpenCode's own connection identity**, the MCP server OpenCode runs for the alias, not a Tavily account
or organisation. `verified: false` says the plugin cannot vouch for it. `probe` reads no web content, claims no scopes,
and does not prove that the OAuth token is valid; `status` and a tool call do. A grant or connection for one alias never
answers for another: a wrong account fails verification without showing another account's access.

## Per-alias raw tools

Tavily's five reviewed pass-through rows are declared per alias: `tavily-work_tavily_search` for `work`,
`tavily-personal_tavily_search` for `personal`, and `tavily_tavily_search` for `default`. Every raw row declares
`effect: "ask"` and follows the access level: allowed by default under `all`, asking with required metadata and
`"price unknown"` cost under `ask-changes`, and refused under `read-only`; a user OpenCode rule always applies. The
bounded `plan_search`/`commit_search` and its four sibling pairs show more before the person decides and run their own
inner call once through `createMcpActionAllowance`. The derivation is the contract's `serverOf` and `toolAction`, and
the access rules emit one rule per alias. A rule, grant or saved approval for one alias never reaches another alias's
tool. No `mcp:*` wildcard row is declared; a Tavily tool outside the five reviewed rows matches no generated rule, so it
asks under `ask-changes`, is refused under `read-only` and follows the user's rules under `all` until a release adds it.

There is no per-alias setting beyond the alias itself. A profile is an empty object, and a secret never goes in one.
