/**
 * The handler table: one entry per method the manifest declares, by the method's name.
 *
 * A handler says what one method looks like and does the work; `register` adds the account selector, the doors, the
 * permission assertions and the answer checks. The provider is the only layer that reads OpenCode's MCP servers and
 * runs one of Tavily's tools.
 */
import type { AccountTelemetry } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { HandlerTable, McpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"
import type { ServerList } from "../provider/client.ts"
import type { ToolHost } from "../provider/tools.ts"
import { accountsHandler } from "./accounts.ts"
import { actionHandlers } from "./actions.ts"
import { probeHandler } from "./probe.ts"
import { statusHandler } from "./status.ts"

/** The plugin state the handlers may read, built once in `setup`. Nothing is written after `register` returns. */
export interface HandlerRuntime {
  /** The validated manifest: the name, the title, the host range and the tested releases. */
  readonly manifest: Manifest
  /** The installed package's version, as `status` reports it. */
  readonly version: string
  /** The OpenCode release the plugin runs on: `ctx.app.version`. */
  readonly hostVersion: string
  /** The plugin's options, from which `status` reads the account profiles. */
  readonly options: Readonly<Record<string, unknown>>
  /** OpenCode's live MCP server list, which `status`, `probe` and every commit read. */
  readonly mcp: ServerList
  /** OpenCode's tool list, where each alias's Tavily tools are: every commit runs one through it. */
  readonly tool: ToolHost
  /** The shared MCP allowance, so a commit's fresh inner call can run its vendor tool. */
  readonly mcpAllowance?: McpActionAllowance | undefined
  /** Optional read-only integration connection view for `accounts_list`. */
  readonly integration?: {
    readonly connection?: {
      readonly active: (integrationID: string) => Promise<{ readonly type: string; readonly id?: string; readonly label?: string } | undefined>
    }
  }
  /** What account registration could not do; `status` reports the first one. */
  readonly accountProblems: readonly string[]
  /** The account recorder, built once in `setup`: `status` gives it every status list it answers. */
  readonly accountEvents: AccountTelemetry
}

/** Every method's handler. */
export function handlersFor(runtime: HandlerRuntime): HandlerTable {
  return {
    status: statusHandler(runtime),
    accounts_list: accountsHandler(runtime),
    probe: probeHandler(runtime),
    ...actionHandlers({
      plugin: runtime.manifest.plugin.name,
      tool: runtime.tool,
      mcp: runtime.mcp,
      mcpAllowance: runtime.mcpAllowance,
    }),
  }
}
