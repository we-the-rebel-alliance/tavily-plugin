/**
 * Routes for Tavily's action-backed pass-through MCP tools.
 *
 * Each raw Tavily tool that backs a declared action is mapped to that action, so the shared MCP guard follows the
 * access level on a direct raw call: allow-by-default under `all`, ask with required metadata under `ask-changes`, and
 * refused under `read-only`, with a user OpenCode rule always applying. A commit's own fresh inner call is allowed
 * through `McpActionAllowance.dispatch` while the commit is in flight. The allowance takes full per-alias action keys
 * because Tavily's raw tool names start with the plugin name, beside the `default` alias's server name.
 */
import { toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import { accountName } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { manifest } from "./manifest.ts"

export const MCP_ROUTES: Readonly<Record<string, string>> = {
  tavily_search: "tavily.search",
  tavily_extract: "tavily.extract",
  tavily_map: "tavily.map",
  tavily_crawl: "tavily.crawl",
  tavily_research: "tavily.research",
}

/** Full per-alias action routes for the configured aliases. */
export function mcpRoutesFor(aliases: readonly string[]): Readonly<Record<string, string>> {
  const routes: Record<string, string> = {}
  for (const alias of aliases.length === 0 ? ["default"] : aliases) {
    const server = accountName(manifest.plugin.name, alias)
    for (const [tool, action] of Object.entries(MCP_ROUTES)) routes[toolAction(server, tool)] = action
  }
  return routes
}
