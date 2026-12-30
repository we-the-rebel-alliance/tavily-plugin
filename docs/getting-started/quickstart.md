# Quick start

This page starts once the plugin is installed and the `default` alias is signed in;
[installation](installation.md) has both steps. One account needs no option at all.

## 1. Ask for status

Ask the agent to call `tools.tavily.status`. It names the version, the OpenCode host, every alias with its state and one
next step. It spends nothing. `tools.tavily.probe` names OpenCode's MCP connection for an alias, without spending or
claiming a verified Tavily grant.

## 2. Which paid route is supported

Direct calls to the five action-backed raw Tavily tools (`tavily_tavily_search` and the other provider tool names)
follow the access level: allowed by default under `all`, asking with required metadata and `"price unknown"` cost
under `ask-changes`, and denied under `read-only`; an explicit user OpenCode rule always applies. The five bounded
`plan_*`/`commit_*` actions show more before the person decides and run on plain OpenCode through the same permission
rules. `status`, `accounts_list`, `probe` and OpenCode's free `webfetch` spend nothing.

## 3. Search, read, map, crawl and research

The five bounded actions are `tavily.search`, `tavily.extract`, `tavily.map`, `tavily.crawl` and `tavily.research`.
Each has a read `plan_*` preview and a write `commit_*` method:

| Capability | Preview | Commit |
| --- | --- | --- |
| Search the web | `plan_search` | `commit_search` |
| Read pages | `plan_extract` | `commit_extract` |
| Map a site | `plan_map` | `commit_map` |
| Crawl a site | `plan_crawl` | `commit_crawl` |
| Run cited research | `plan_research` | `commit_research` |

Set `search_depth: "basic"` unless a basic search missed, because advanced search costs twice as much. Every preview's
structured `cost` carries a numeric `maxCredits` bound, marks the USD price unknown and marks the credit schedule
unverified; credits are never converted to dollars. Prefer OpenCode's free `webfetch` for a URL you already have, and
use the bounded extract action when it fails, for several URLs, or to narrow a long page with `query`. For a site,
`plan_map` lists addresses without reading pages, while `plan_crawl` reads them; set `limit`. Paid Extract, Map and
Crawl always request Tavily's usage report, and every commit reconciles the provider-reported `usage.credits` against
`maxCredits` as provider-reported evidence, not host-authoritative settlement. For research, propose the scope and cost
first and follow the
[tavily-research skill](https://github.com/we-the-rebel-alliance/tavily-plugin/blob/master/skills/tavily-research/SKILL.md).
Research plans take task text, `model` and up to 5 small base64 `files`, whose names and sizes the question shows; other
fields are refused with `INPUT_INVALID`.

## 4. Where the account goes

`probe` and every `plan_*` method take `account`; with one alias it may be omitted, with several an omitted account is
`ACCOUNT_REQUIRED`, and an unknown alias is `ACCOUNT_UNKNOWN`. A `commit_*` method takes only the `planId` its preview
answered and resolves its account from the stored plan. `status` takes no account. Raw pass-through tool names carry
the alias and follow the access level: allowed by default under `all`, prompting under `ask-changes`, denied under
`read-only`.

## 5. Several accounts

Add a profile for each alias in the plugin's entry in `opencode.json`; a profile is empty, because the alias is the whole
setting:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/tavily-plugin#v0.0.16",
      "options": {
        "accounts": { "work": {}, "personal": {} }
      }
    }
  ]
}
```

Each alias gets its own server and its own sign-in. [Accounts](../accounts.md) has the rest.

## Next

- [Configuration](../configuration.md) sets every option.
- [Capabilities](../capabilities.md) lists every method and its class.
- [Security](../security.md) says what leaves the machine and what each call costs.
- [Troubleshooting](../guides/troubleshooting.md) answers a call that failed.
