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

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|

### Actions

| Action | Effects | Preview | Commit |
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
  no Tavily sign-in; `status` reports that. `accounts_list` is also a free read with no cost field and no provider call.
- **The five `mcp:` rows are Tavily's own tools, and they follow the access level.** The plugin does not register,
  wrap or proxy them: the hosted server owns their schemas. Each row keeps `class: "write"`, its operation and
  `effect: "ask"`. Under the default `access: "all"` permissions are allow-by-default, so a direct raw call runs without
  a forced prompt; `ask-changes` asks before it with required metadata and `"price unknown"` cost; `read-only` refuses
  it; and a user OpenCode `ask` or `deny` rule or `effect: "deny"` always applies. The bounded `plan_*`/`commit_*`
  actions show the exact call and credit bound before the person decides, and run their own inner call once through
  `createMcpActionAllowance`.
- **No `mcp:*` wildcard row is declared.** The five concrete rows carry their own reviewed policy; a Tavily tool added
  later matches no generated rule, so it asks under `ask-changes`, is refused under `read-only` and follows the user's
  OpenCode rules under `all` until a release reviews it and adds it to the expansion.
- **Per-alias names.** The alias is the MCP server, and the tool name carries it. OpenCode names a native tool
  `<server>_<tool>`: `tavily_tavily_search` for `default`, `tavily-work_tavily_search` for `work`. In Code Mode the alias
  namespace is `tools["tavily-work"].tavily_search` for `work`. A Tavily raw tool takes no `account` field; only `probe`
  and the five `plan_*` methods take one, and a `commit_*` takes only its `planId`. A permission rule for one alias
  never matches another alias's tool.
- **Five spend actions, each previewed and then committed.** `tavily.search`, `tavily.extract`, `tavily.map`,
  `tavily.crawl` and `tavily.research` are the same five calls, each with `effects: ["spend"]`. A `plan_*` method writes
  nothing, calls neither Tavily nor its MCP server, validates the parameters the vendor's schema declares, and answers
  the exact call, the account whose credits it spends, what changes and a structured `cost` object with a numeric
  `maxCredits` bound. Its `price` is `status: "unknown"` with `usdPerCredit: null`, and its `schedule` is
  `status: "unverified"` with no recorded source or retrieval date; credits are never converted to dollars. The
  register mints the single-use `planId`. Each `commit_*` method takes only `{ planId }`, declares no account because
  the register resolves the alias from the stored plan, and declares `effect: "ask"`. Under `ask-changes` it asks once
  in total with required metadata and no saved answer; under `all` it runs without a forced prompt, so show the preview
  and agree first; under `read-only` it is refused; and a user OpenCode rule always applies. It recomputes the exact
  provider call, parties, summary and cost from the stored plan and refuses any
  mismatch before running Tavily's own tool through OpenCode's executor. Paid Extract, Map and Crawl always request
  `include_usage: true`, and every commit reconciles the whole-number provider-reported `usage.credits` against the
  previewed `maxCredits`; above-bound usage is marked `withinBound: false`, missing or unusable usage is left out, and the
  answer's `usage` is marked `source: "provider-reported"` and `hostSettlement: "not-claimed"`, never host-authoritative
  billing settlement. A plan another action answered, another alias made, or whose parameters, cost, parties or summary
  changed is refused with `PLAN_INVALID`. A timeout or other uncertain outcome is never retried automatically; the
  consumed plan is not executable again.
- **A research plan accepts optional small base64 files.** `plan_research` and `commit_research` take `input`, optional
  `model`, and up to 5 base64 `files` that fit within the 32,000-byte plan budget. Attached file names and decoded byte
  sizes appear first in the preview question so the person sees what leaves the machine. Larger attachments are refused
  with `INPUT_INVALID`.
- **Works on plain OpenCode.** Every `plan_*` and `commit_*` call runs on stock OpenCode through the contract's
  permission rules. Under `all` permissions are allow-by-default; under `ask-changes` every mutating call asks freshly
  with `metadata: { required: true, input }` and no saved answer; under `read-only` every mutating call is refused; a
  user rule or manifest `effect: "deny"` always applies. A definite refusal keeps its own code, and only an unknown
  outcome is `UNAVAILABLE`.
- **No sources and no bus event.** Every one of Tavily's five MCP tools spends credits when called, so a snapshot or
  events source would need a metered `dailyLimit` and would still bypass the preview-then-commit cost bound. The plugin
  therefore declares no source and no feed, has no cursor and no `changed` nudge, and a spend action changes nothing a
  source could show.
- **Tavily's hosted-server instructions are not recorded.** An unauthenticated `initialize` answers `401
  Unauthorized`, and no signed-in account was available when this plugin was written. The plugin neither repeats nor
  counters text it has not read.
- **Every committed paid call spends Tavily credits.** The unverified credit schedule is in
  [Security](security.md#spending) and in the `tavily` skill; no USD price per credit is recorded. The plugin sets no
  local spending limit and cannot read the balance, and it never retries an uncertain call automatically.
