/**
 * The provider: Tavily's hosted MCP server, as OpenCode runs it.
 *
 * The vendor's server owns the tools and the account. This module is the one place the plugin names Tavily's endpoint,
 * and the one place it reads OpenCode's MCP server list, so `status` and `probe` answer from the host's own view
 * rather than a copy. The plugin makes no network call itself.
 */
import type { AccountSignal, MCPServerConfig } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { accountLabel, accountName, redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { OAuthOverrides } from "../oauth.ts"

/** Tavily's hosted MCP server. One server per alias uses it; the plugin adds no path and no query. */
export const MCP_URL = "https://mcp.tavily.com/mcp/"

/** One MCP server's state, as OpenCode reports it. The strings are the host's; an unknown one is an error for status. */
interface ServerStatus {
  readonly status: string
  readonly error?: string | undefined
}

/** One MCP server entry from `ctx.mcp.list()`. */
export interface ServerEntry {
  readonly name: string
  readonly status: ServerStatus
  readonly integrationID?: string
}

/** One configured account's non-secret summary for `accounts_list`. */
export interface AccountListEntry {
  readonly account: string
  readonly server: string
  readonly integrationID?: string
  readonly credentialID?: string
  readonly label: string
  readonly active: boolean
}

/** The live read of OpenCode's MCP servers: one `list()` call, never a cached copy. */
export interface ServerList {
  list(): Promise<{ readonly data: readonly ServerEntry[] }>
}

/** What the per-alias server config sets: how long one call may run, and optional OAuth redirect overrides. */
interface ServerConfigInput {
  /** The MCP server's `timeout.execution`, from the plugin's `executionTimeoutMs`. */
  readonly executionTimeoutMs: number
  /** Optional hosted or loopback OAuth redirect settings forwarded to OpenCode. */
  readonly oauth?: OAuthOverrides
}

/**
 * The MCP server config for one alias. OpenCode keys OAuth per server, so two aliases are two independent sign-ins.
 *
 * Only the fields OpenCode 2.6.7's remote config defines: the server name (`tavily`, `tavily-work`) is what tells
 * aliases apart, because that config has no display-title field.
 */
export function serverConfig(input: ServerConfigInput): MCPServerConfig {
  const oauth: Record<string, unknown> = {
    ...(input.oauth?.redirectUri === undefined ? {} : { redirect_uri: input.oauth.redirectUri }),
    ...(input.oauth?.callbackPort === undefined ? {} : { callback_port: input.oauth.callbackPort }),
  }
  return {
    type: "remote",
    url: MCP_URL,
    oauth,
    timeout: { execution: input.executionTimeoutMs },
  }
}

/** The MCP server name for one alias: `tavily` for `default`, `tavily-<alias>` otherwise. */
export function serverName(plugin: string, alias: string): string {
  return accountName(plugin, alias)
}

/** OpenCode's own connection identity for an alias: the MCP server it runs, not a Tavily account. */
interface ConnectionOwner {
  readonly id: string
  readonly label: string
  readonly verified: false
}

/** The owner `probe` reports: `mcp:<server name>`, labelled by the vendor's title and the alias. */
export function connectionOwner(plugin: string, title: string, alias: string): ConnectionOwner {
  return { id: `mcp:${serverName(plugin, alias)}`, label: accountLabel(title, alias), verified: false }
}

/** OpenCode's MCP servers, or a refusal when the host cannot list them. */
export async function serverEntries(mcp: ServerList): Promise<readonly ServerEntry[]> {
  return (await mcp.list()).data
}

/** The entry with this name, or undefined when OpenCode lists no such server. */
export function findServer(entries: readonly ServerEntry[], name: string): ServerEntry | undefined {
  return entries.find((entry) => entry.name === name)
}

/**
 * One MCP server state as the contract's account signal.
 *
 * A failure's reason is redacted and cut to 160 characters here, so nothing the host printed can carry a credential
 * into status. A state the host adds later is an error, never `ready`.
 */
export function signalFor(entry: ServerEntry | undefined): AccountSignal {
  if (entry === undefined) return { state: "error", reason: "OpenCode lists no such server" }
  const status = entry.status
  switch (status.status) {
    case "connected":
      return { state: "ready" }
    case "needs_auth":
      return { state: "needs_sign_in" }
    case "failed":
      return { state: "error", reason: redactReason(status.error ?? "the server failed") }
    case "disabled":
      return { state: "error", reason: "the server is disabled" }
    case "pending":
      return { state: "error", reason: "the server is still connecting" }
    default:
      return { state: "error", reason: redactReason(`the server reports ${status.status}`) }
  }
}

/**
 * Every alias's signal, from one live read of OpenCode's server list.
 *
 * A host that cannot list its MCP servers throws, and the caller owns the answer: `status` turns a failed read into an
 * error for every declared alias and one problem, because an answer it does not have is unknown, never `ready`.
 */
export async function signals(mcp: ServerList, plugin: string, aliases: readonly string[]): Promise<Record<string, AccountSignal>> {
  const entries = await serverEntries(mcp)
  return Object.fromEntries(aliases.map((alias) => [alias, signalFor(findServer(entries, serverName(plugin, alias)))]))
}

function cleanLabel(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback
  const cleaned = value.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim()
  return cleaned === "" ? fallback : cleaned.slice(0, 200)
}

/**
 * Non-secret account summaries for `accounts_list`: reads `mcp.list()` and optional connection metadata without
 * mutating active credentials.
 */
export async function accountInfos(
  mcp: ServerList,
  plugin: string,
  title: string,
  aliases: readonly string[],
  connection?: { readonly active: (integrationID: string) => Promise<{ readonly type: string; readonly id?: string; readonly label?: string } | undefined> },
): Promise<readonly AccountListEntry[]> {
  const entries = await serverEntries(mcp).catch(() => [] as readonly ServerEntry[])
  return Promise.all(
    aliases.map(async (alias) => {
      const name = serverName(plugin, alias)
      const entry = findServer(entries, name)
      const integrationID = typeof entry?.integrationID === "string" && entry.integrationID !== "" ? entry.integrationID : undefined
      let credentialID: string | undefined
      let rawLabel: unknown
      if (integrationID !== undefined && connection !== undefined) {
        const activeConn = await connection.active(integrationID).catch(() => undefined)
        if (activeConn?.type === "credential") {
          if (typeof activeConn.id === "string" && activeConn.id !== "") credentialID = activeConn.id
          rawLabel = activeConn.label
        }
      }
      const active = entry?.status.status === "connected"
      return {
        account: alias,
        server: name,
        ...(integrationID === undefined ? {} : { integrationID }),
        ...(credentialID === undefined ? {} : { credentialID }),
        label: cleanLabel(rawLabel, accountLabel(title, alias)),
        active,
      }
    }),
  )
}
