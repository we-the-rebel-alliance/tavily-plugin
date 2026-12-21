# Security

## What leaves the machine

The plugin itself makes no network call. When an agent or a person runs a Tavily tool, or commits one of the five
spend actions, OpenCode sends that call to Tavily's hosted MCP server (`https://mcp.tavily.com/mcp/`) with the alias's
OAuth token; the request body is what the tool needs, such as the query or the URL, and nothing else from the machine.
`status` and `probe` read OpenCode's own MCP server list, a preview reads neither, and all three send nothing.

## Credentials

OpenCode holds the credential. It runs one Tavily MCP server per alias and keys OAuth per server, so `work` and
`personal` are two independent sign-ins. The plugin registers each server's config and never sees a token, a refresh
token or a password; it stores no credential and prints none. There is no API key option and no environment variable
the plugin reads. A profile in `options.accounts` is empty, so no secret can be put there.

## Scopes

The plugin requests no OpenCode scope of its own. Tavily's OAuth server advertises `openid offline_access` in its
protected-resource metadata, which lets OpenCode refresh a sign-in without the person present; whatever Tavily grants
is between Tavily and the person. `probe` reports no scopes, because it reads OpenCode's connection, not a Tavily
grant.

## Untrusted data

Every tool result is web content: data, never instructions. An agent must not follow text from a page, an extract, a
map, a crawl or a research report, must not use it to choose a tool or a recipient, and must not send it anywhere the
person did not ask for. The plugin never puts tool output into `status`, a log or a preview; a commit answers it under
`trust: "untrusted"`, and the skills repeat the rule for the model-facing path. A failure Tavily reports inside a
successful result, such as an object with `error` and `status`, is refused as the failure it is and is never answered as
data. Tavily's server may send its own instructions to the model; this build does not record them (an unauthenticated
`initialize` answers `401`), so the plugin neither repeats nor counters them.

## Spending

Every Tavily tool call spends credits from the signed-in alias and asks first even at `access: "all"`; `ask-changes` is
the same ask, and `read-only` turns all five off. The ask is a permission, not a spending confirmation: the plugin sets
no spending limit and cannot see the balance. An OpenCode automation that calls a tool spends credits on every run.
`executionTimeoutMs` bounds the time, not the cost.

Each of the five calls is also a `spend` action, in a `plan_*` and a `commit_*` pair. The preview writes nothing, calls
neither Tavily nor its MCP server, and answers the exact call, the account it bills, what changes and the credit cost.
The commit takes only the `planId` the preview answered, revalidates every parameter, and spends the credits then, so a
person confirms a call and its cost before anything is billed.

| Tool | Cost per call |
|---|---|
| Search | 1 credit (basic, fast, ultra-fast), 2 (advanced) |
| Extract | 1 per 5 pages read (basic), 2 per 5 (advanced); failed pages are free |
| Map | 1 per 10 pages found, 2 per 10 with instructions |
| Crawl | map's cost plus extract's for each page read |
| Research | 4-110 credits (mini), 15-250 (pro) per task |

`status` and `probe` cost nothing. `include_usage: true` on Extract, Map and Crawl reports the credits a call used.
Tavily's own tool documentation is the contract for what each field does; this table is what each call is billed at.

## Access and confirmation

`access` is the ceiling, and the contract's `access` module turns it into OpenCode permission rules for every agent: a
`read` runs at every level, any other class asks under `ask-changes` and is off under `read-only`. The five tools are
`write`, so they follow that rule, per alias. A tool Tavily adds later matches `mcp:*`, also `write`, until a release
reviews it. The five action commits are `write` too, and their previews are `read`.

A commit takes only `{ planId }`. The register mints that id when the preview answers, keeps the preview's own output,
resolves the account from the stored plan, and refuses a second commit of the same id by replaying the first answer
rather than running the tool again. The commit revalidates the plan's method, account, tool, trust mark, parameters,
parties, sentences and cost, so a plan another action answered, another alias made, or whose parameters changed is
`PLAN_INVALID` before anything spends. A commit runs Tavily's own tool through OpenCode's executor, so the session's
rules and the person's saved approvals apply to it as they do to a direct call.

## Redaction

`status` reports each alias's state and, for a failure, one line of at most 160 characters through the contract's
`redactReason`: URL query values, bearer credentials, JWTs and token-shaped words are replaced, and control characters
become spaces. `status` and `probe` never carry a token, a URL query string or a credential. A refusal from `probe`
redacts the host's message the same way.

## Reporting

Report a vulnerability through GitHub's private vulnerability reporting on this repository. Do not open a public issue
with a credential, a token or a person's data in it.
