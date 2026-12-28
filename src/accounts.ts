/**
 * The account wiring for the `mcp` mechanism: one vendor MCP server per alias, through the contract's `accounts`
 * module, plus per-alias disconnect/revoke cleanup.
 */
import { accountName, accountsOf, registerAccounts, type AccountsContext, type AccountsRegistration } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { mergeOAuthOverrides, parseOAuthOverrides, type OAuthOverrides } from "./oauth.ts"
import { serverConfig, type ServerEntry } from "./provider/client.ts"
import type { PluginOptions } from "./options.ts"

/** Context with optional event/list/connection hooks for per-alias disconnect cleanup. */
export type TavilyAccountsContext = AccountsContext & {
  readonly mcp: AccountsContext["mcp"] & {
    readonly list?: () => Promise<{ readonly data: readonly ServerEntry[] }>
  }
  readonly integration: AccountsContext["integration"] & {
    readonly connection?: {
      readonly active: (integrationID: string) => Promise<{ readonly type: string; readonly id?: string; readonly label?: string } | undefined>
    }
  }
  readonly event?: {
    readonly subscribe: (options: {
      readonly types?: readonly ("integration.updated" | "mcp.status.changed" | "credential.updated" | "credential.switched")[]
      readonly signal?: AbortSignal
    }) => AsyncIterable<unknown>
  } | undefined
}

/** Account registration result with per-alias revoke cleanup and watcher disposal. */
export interface TavilyAccountsRegistration extends AccountsRegistration {
  revoke(alias: string): Promise<void>
  dispose(): Promise<void>
}

interface RegisterHooks {
  readonly onRevoke?: (alias: string) => void | Promise<void>
}

const WATCHED_EVENTS = ["integration.updated", "mcp.status.changed", "credential.updated", "credential.switched"] as const

/**
 * Register one MCP server per alias, wire per-alias revoke cleanup, and return what was registered.
 */
export async function registerMcpAccounts(
  context: TavilyAccountsContext,
  manifest: Manifest,
  options: Readonly<Record<string, unknown>>,
  settings: PluginOptions,
  hooks: RegisterHooks = {},
): Promise<TavilyAccountsRegistration> {
  const plan = accountsOf(manifest, options)
  const aliases = plan.ok ? plan.value.accounts.map((account) => account.alias) : []
  const resolvedOAuth = new Map<string, OAuthOverrides | undefined>()
  if (plan.ok) {
    for (const account of plan.value.accounts) {
      const aliasOAuth = parseOAuthOverrides(account.profile?.oauth, `options.accounts.${account.alias}.oauth`, false)
      resolvedOAuth.set(account.alias, mergeOAuthOverrides(settings.oauth, aliasOAuth, account.alias))
    }
  }
  const registration = await registerAccounts(context, {
    manifest,
    options,
    server: (account, _name) => {
      const oauth = resolvedOAuth.get(account.alias)
      return serverConfig({
        executionTimeoutMs: settings.executionTimeoutMs,
        ...(oauth === undefined ? {} : { oauth }),
      })
    },
  })
  const lastState = new Map<string, { readonly connected: boolean; readonly credentialID?: string }>()
  const serverToAlias = new Map<string, string>(aliases.map((alias) => [accountName(manifest.plugin.name, alias), alias]))

  const revoke = async (alias: string): Promise<void> => {
    if (!aliases.includes(alias)) return
    lastState.delete(alias)
    await hooks.onRevoke?.(alias)
  }

  const checkAlias = async (alias: string): Promise<void> => {
    if (context.mcp.list === undefined) return
    const name = accountName(manifest.plugin.name, alias)
    const entry = (await context.mcp.list().catch(() => undefined))?.data.find((item) => item.name === name)
    if (entry === undefined) return
    const connected = entry.status.status === "connected"
    let credentialID: string | undefined
    if (entry.integrationID !== undefined && context.integration.connection !== undefined) {
      const active = await context.integration.connection.active(entry.integrationID).catch(() => undefined)
      if (active?.type === "credential" && typeof active.id === "string" && active.id !== "") {
        credentialID = active.id
      }
    }
    const previous = lastState.get(alias)
    lastState.set(alias, { connected, ...(credentialID === undefined ? {} : { credentialID }) })
    if (previous === undefined) return
    const disconnected = previous.connected && (entry.status.status === "needs_auth" || !connected)
    const credentialDropped = previous.credentialID !== undefined && credentialID === undefined
    const credentialReplaced = previous.credentialID !== undefined && credentialID !== undefined && previous.credentialID !== credentialID
    if (disconnected || credentialDropped || credentialReplaced) {
      await hooks.onRevoke?.(alias)
    }
  }

  const stopped = new AbortController()
  let watchTask: Promise<void> | undefined
  const subscribe = context.event?.subscribe
  if (subscribe !== undefined && context.mcp.list !== undefined && aliases.length > 0) {
    watchTask = (async () => {
      try {
        for (const alias of aliases) {
          if (stopped.signal.aborted) break
          await checkAlias(alias).catch(() => undefined)
        }
        for await (const event of subscribe({ types: [...WATCHED_EVENTS], signal: stopped.signal })) {
          if (stopped.signal.aborted) break
          const fired = event as { readonly type?: string; readonly data?: { readonly server?: string } }
          if (fired.type === "mcp.status.changed" && fired.data?.server !== undefined) {
            const alias = serverToAlias.get(fired.data.server)
            if (alias !== undefined) await checkAlias(alias).catch(() => undefined)
            continue
          }
          for (const alias of aliases) {
            if (stopped.signal.aborted) break
            await checkAlias(alias).catch(() => undefined)
          }
        }
      } catch {
        // Subscription errors never break plugin lifecycle.
      }
    })()
  }

  return {
    ...registration,
    revoke,
    async dispose() {
      stopped.abort()
      await watchTask?.catch(() => undefined)
    },
  }
}
