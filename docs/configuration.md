# Configuration

Every option is set in the plugin's entry in `opencode.json`. The table below is generated from
`capabilities.options`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do: all runs every non-denied method without forcing a prompt, ask-changes prompts every mutating call, read-only denies every mutating call; a method's effect deny always refuses. |
| `accounts` | object | none | One profile per account alias. Optionally configure per-alias oauth redirect overrides; no secret goes in a profile. |
| `oauth` | object | none | Default OAuth redirect overrides for remote or hosted OpenCode instances. |
| `allowUntestedHost` | boolean | `false` | Accepted and has no effect. The plugin starts on any OpenCode version; status reports versions other than 2.6.7 as untested. |
| `websearch` | boolean | `true` | Select OpenCode's built-in Tavily provider for the websearch tool when nothing earlier chose one. |
| `executionTimeoutMs` | integer | `900000` | How long one Tavily tool call may run, in milliseconds: 1 minute to 1 hour. Research needs the most time. |
<!-- /generated:configuration -->

## One account

No options are needed: the plugin serves one `default` account, whose MCP server is `tavily`.
Open `/mcps`, choose `tavily` and sign in, or run `opencode mcp auth tavily`.

## Several accounts

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/tavily-plugin#v0.0.16",
      "options": {
        "access": "ask-changes",
        "accounts": {
          "work": {},
          "personal": {}
        },
        "websearch": true,
        "executionTimeoutMs": 900000,
        "allowUntestedHost": false
      }
    }
  ]
}
```

- **`access`** is the ceiling: under `all` permissions are allow-by-default and every non-denied method runs without
  forcing a prompt; `ask-changes` prompts every mutating call with required metadata and no saved answer; `read-only`
  denies every mutating call; a manifest `effect: "deny"` and an explicit user OpenCode rule always apply. Raw
  pass-through Tavily tools are `write` and follow the same access level: under `ask-changes` a direct call prompts with
  required metadata and `"price unknown"` cost, under `read-only` it is denied, and under `all` it follows the person's
  rules. The five action commits are `write` beside their `read` `plan_*` previews; show the preview and agree before
  committing, because under `all` no prompt is forced and every paid action previews its Tavily credits before commit.
  No `mcp:*` wildcard row is declared; a tool outside the five reviewed rows matches no generated rule, so it prompts
  under `ask-changes`, is denied under `read-only` and follows the user's rules under `all`. A rule the person or an
  app adds later still wins for one tool.
  `status` does not repeat the level; `status.unguardedAgents` and `nextStep` report an agent whose generated rules are
  missing.
- **`accounts`** is one profile per alias. Each alias gets its own MCP server (`tavily-work`, `tavily-personal`) and its
  own OAuth sign-in. Optionally set `accounts.<alias>.oauth` to override the top-level `oauth` redirect settings; no
  secret goes in a profile.
- **`oauth`** sets default `redirectUri` (and `callbackPort` for `https:` redirects) for remote or hosted OpenCode
  instances.
- **`websearch`** (default `true`) selects OpenCode's built-in Tavily web search provider when nothing earlier chose
  one. The plugin adds no provider of its own. A `websearch` choice in `opencode.json` is applied by OpenCode after
  package plugins, so that choice wins; the plugin cannot see it. `false` leaves OpenCode's web search completely alone.
- **`executionTimeoutMs`** (default `900000`, 1 minute to 1 hour) is the MCP server's `timeout.execution`: how long one
  Tavily tool call may run. Research needs the most time; OpenCode's own default is 12 hours, which does not stop a call
  that hangs.
- **`allowUntestedHost`** (default `false`) is accepted and has no effect. The plugin is made for OpenCode `2.6.7`;
  another version still starts, and `status` reports it as untested. Only a missing host API refuses, naming it.

A value outside the schema is `OPTIONS_INVALID` and setup stops before anything is registered.
