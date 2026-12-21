# Capabilities

Every method, source, action and bus event the manifest declares.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | none |
| `probe` | read | optional | none |
| `plan_search` | read | optional | none |
| `commit_search` | write | none | `tavily_search` |
| `plan_extract` | read | optional | none |
| `commit_extract` | write | none | `tavily_extract` |
| `plan_map` | read | optional | none |
| `commit_map` | write | none | `tavily_map` |
| `plan_crawl` | read | optional | none |
| `commit_crawl` | write | none | `tavily_crawl` |
| `plan_research` | read | optional | none |
| `commit_research` | write | none | `tavily_research` |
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

## Notes

- **`status`** reads no account and costs nothing. It reports the plugin's version, the OpenCode host, one entry per
  alias from OpenCode's own MCP server state, the agents whose rules no longer match the generated access rules, and
  one next step. It has no `access` field: the level is the `access` option and the rules it generates;
  `unguardedAgents` and `nextStep` report an agent that no longer holds them.
- **`probe`** reads one account and costs nothing. Its owner is OpenCode's connection identity, the MCP server it runs
  for the alias (`mcp:tavily-work`), not a Tavily account: `verified: false` says so. It reads no web content and proves
  no Tavily sign-in; `status` reports that.
- **The five `mcp:` methods are Tavily's own tools.** The plugin does not register, wrap or proxy them: the hosted
  server owns their schemas and runs them. Each is declared so a consumer knows its access class before it calls one.
  `mcp:tavily_search` has the operation `tavily_search`, which is the server's own tool name. Each declares
  `effect: "ask"`, so a call asks first even at `access: "all"`: a billed call is never silent.
- **`mcp:*`** is the same class, `write`, with `effect: "ask"`: a Tavily tool added later is a change until a release
  reviews it, so it asks even at `access: "all"`. The explicit rows give each known tool its true class, and the access
  rules put the wildcard before the specific rules so a known tool keeps its own.
- **Per-alias names.** The alias is the MCP server, and the tool name carries it. OpenCode names a native tool
  `<server>_<tool>`: `tavily_tavily_search` for `default`, `tavily-work_tavily_search` for `work`. In Code Mode the alias
  is the namespace: `tools.tavily.tavily_search` for `default`, `tools["tavily-work"].tavily_search` for `work`. A Tavily
  tool takes no `account` field; only `probe` and the five `plan_*` methods take one. A permission rule for one alias
  never matches another alias's tool.
- **Five spend actions, each previewed and then committed.** `tavily.search`, `tavily.extract`, `tavily.map`,
  `tavily.crawl` and `tavily.research` are the same five calls as `effect: "spend"`. A `plan_*` method writes nothing, calls
  neither Tavily nor its MCP server, validates the parameters the vendor's schema declares, and answers the exact call,
  the account whose credits it spends, what changes and the credit cost; the register mints the single-use `planId`. A
  `commit_*` method takes only `{ planId }` and declares no account, because the register resolves the alias from the
  stored plan; it revalidates every field of that plan and runs Tavily's own tool through OpenCode's executor, so the
  session's rules still apply to it. A plan another action answered, another alias made, or whose parameters changed is
  refused with `PLAN_INVALID`.
- **A research plan carries text only.** `plan_research` and `commit_research` take the task description, not a file
  list: a base64 `files` list of up to 80,000 words exceeds the plan's 64 KiB limit, so a request with files runs
  `tavily_research` directly instead.
- **No sources and no bus event.** There is no feed to poll, because the vendor's MCP server owns its answers and the
  plugin cannot read it, so it has no cursor and no `changed` nudge. A spend action changes nothing a source could show.
- **Tavily's hosted-server instructions are not recorded.** An unauthenticated `initialize` answers `401
  Unauthorized`, and no signed-in account was available when this plugin was written. The plugin neither repeats nor
  counters text it has not read.
- **Every tool call spends Tavily credits.** The per-tool prices are in [Security](security.md#spending) and in the
  `tavily` skill; the plugin sets no spending limit.
