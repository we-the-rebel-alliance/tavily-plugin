import assert from "node:assert/strict"
import { test } from "node:test"
import { accountsOf, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { manifest } from "../src/manifest.ts"
import { registerMcpAccounts, type TavilyAccountsContext, type TavilyAccountsRegistration } from "../src/accounts.ts"
import { pluginOptions } from "../src/options.ts"

/** A context with the two transforms, capturing the MCP servers a plugin registers. */
function context(existing: Readonly<Record<string, Record<string, unknown>>> = {}) {
  const servers = new Map<string, Record<string, unknown>>(Object.entries(existing))
  const writes: string[] = []
  const fake: TavilyAccountsContext = {
    integration: {
      transform: async () => {
        throw new Error("the mcp mechanism must not touch the integration transform")
      },
    },
    mcp: {
      transform: async (callback) => {
        callback({
          set: (name: string, config: Record<string, unknown>) => {
            writes.push(name)
            servers.set(name, config)
          },
        })
        return { dispose: async () => undefined }
      },
    },
  }
  return { fake, servers, writes }
}

test("the mcp mechanism registers one server per alias, named for the account", async () => {
  const { fake, servers } = context()
  const registration = await registerMcpAccounts(fake, manifest, { accounts: { work: {}, personal: {} } }, pluginOptions({}))
  assert.equal(registration.mechanism, "mcp")
  assert.deepEqual(registration.accounts.map((account) => account.name), ["tavily-work", "tavily-personal"])
  assert.deepEqual(registration.problems, [])
  assert.deepEqual(servers.get("tavily-work"), {
    type: "remote",
    url: "https://mcp.tavily.com/mcp/",
    oauth: {},
    timeout: { execution: 900_000 },
  })
  assert.deepEqual(servers.get("tavily-personal"), {
    type: "remote",
    url: "https://mcp.tavily.com/mcp/",
    oauth: {},
    timeout: { execution: 900_000 },
  })
})

test("with no accounts option the plugin has one default server", async () => {
  const { fake, servers } = context()
  const registration = await registerMcpAccounts(fake, manifest, {}, pluginOptions({}))
  assert.deepEqual(registration.accounts.map((account) => account.name), ["tavily"])
  assert.deepEqual(servers.get("tavily"), {
    type: "remote",
    url: "https://mcp.tavily.com/mcp/",
    oauth: {},
    timeout: { execution: 900_000 },
  })
})

test("the call time limit reaches every server's timeout.execution", async () => {
  const { fake, servers } = context()
  await registerMcpAccounts(fake, manifest, { accounts: { work: {}, personal: {} } }, pluginOptions({ executionTimeoutMs: 600_000 }))
  for (const name of ["tavily-work", "tavily-personal"]) {
    assert.deepEqual(servers.get(name)?.timeout, { execution: 600_000 })
  }
})

test("a bad alias is reported and registers no server", async () => {
  const { fake, servers, writes } = context()
  const registration = await registerMcpAccounts(fake, manifest, { accounts: { Work: {} } }, pluginOptions({}))
  assert.ok(registration.problems.length > 0)
  assert.equal(servers.size, 0)
  assert.deepEqual(writes, [])
})

test("a server already named for an alias is set to the plugin's config", async () => {
  // The contract's accounts module sets each alias's config; it does not read the entry first. Documented in
  // docs/accounts.md: the plugin owns the servers it names, so a user entry under one of those names is replaced.
  const { fake, servers } = context({ "tavily-work": { type: "remote", url: "https://example.test/mcp" } })
  const reg = await registerMcpAccounts(fake, manifest, { accounts: { work: {} } }, pluginOptions({}))
  assert.deepEqual(servers.get("tavily-work"), {
    type: "remote",
    url: "https://mcp.tavily.com/mcp/",
    oauth: {},
    timeout: { execution: 900_000 },
  })
  await reg.dispose()
})

test("default, work and personal aliases register, resolve and revoke independently", async () => {
  const { fake, servers } = context()
  const revoked: string[] = []
  const reg: TavilyAccountsRegistration = await registerMcpAccounts(
    fake,
    manifest,
    { accounts: { default: {}, work: {}, personal: {} } },
    pluginOptions({}),
    { onRevoke: (alias) => void revoked.push(alias) },
  )
  assert.deepEqual([...servers.keys()].sort(), ["tavily", "tavily-personal", "tavily-work"])
  const plan = accountsOf(manifest, { accounts: { default: {}, work: {}, personal: {} } })
  assert.equal(plan.ok, true)
  if (!plan.ok) return
  assert.deepEqual(resolveAccount(plan.value.accounts, { account: "default" }), { ok: true, alias: "default" })
  assert.deepEqual(resolveAccount(plan.value.accounts, { account: "work" }), { ok: true, alias: "work" })
  assert.deepEqual(resolveAccount(plan.value.accounts, { account: "personal" }), { ok: true, alias: "personal" })

  await reg.revoke("work")
  await reg.revoke("unknown")
  assert.deepEqual(revoked, ["work"])
  await reg.dispose()
})

test("disconnecting one alias via event stream revokes only that alias", async () => {
  const servers = new Map<string, unknown>()
  const states: Record<"default" | "work" | "personal", "connected" | "needs_auth"> = {
    default: "connected",
    work: "connected",
    personal: "connected",
  }
  const activeCreds: Record<string, { type: "credential"; id: string; label: string } | undefined> = {
    mcp_default: { type: "credential", id: "cred_default", label: "Default User" },
    mcp_work: { type: "credential", id: "cred_work", label: "Work User" },
    mcp_personal: { type: "credential", id: "cred_personal", label: "Personal User" },
  }
  let emitEvent: ((event: unknown) => void) | undefined
  let closeEvents: (() => void) | undefined
  const fake: TavilyAccountsContext = {
    integration: {
      transform: async () => undefined,
      connection: {
        active: async (integrationID) => activeCreds[integrationID],
      },
    },
    mcp: {
      transform: async (callback) => {
        callback({ set: (name: string, config: unknown) => void servers.set(name, config) })
        return { dispose: async () => undefined }
      },
      list: async () => ({
        data: [
          { name: "tavily", status: { status: states.default }, integrationID: "mcp_default" },
          { name: "tavily-work", status: { status: states.work }, integrationID: "mcp_work" },
          { name: "tavily-personal", status: { status: states.personal }, integrationID: "mcp_personal" },
        ],
      }),
    },
    event: {
      subscribe: ({ signal }) => ({
        async *[Symbol.asyncIterator]() {
          while (signal?.aborted !== true) {
            const next = await new Promise<unknown | undefined>((resolve) => {
              emitEvent = resolve
              closeEvents = () => resolve(undefined)
              signal?.addEventListener("abort", () => resolve(undefined), { once: true })
            })
            if (next === undefined) break
            yield next
          }
        },
      }),
    },
  }

  const revoked: string[] = []
  const reg = await registerMcpAccounts(
    fake,
    manifest,
    { accounts: { default: {}, work: {}, personal: {} } },
    pluginOptions({}),
    { onRevoke: (alias) => void revoked.push(alias) },
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  states.work = "needs_auth"
  activeCreds.mcp_work = undefined
  emitEvent?.({ type: "mcp.status.changed", data: { server: "tavily-work" } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  closeEvents?.()
  await reg.dispose()

  assert.deepEqual(revoked, ["work"])
})

test("top-level and per-alias oauth redirect overrides forward redirect_uri and callback_port", async () => {
  const { fake, servers } = context()
  const options = {
    oauth: { redirectUri: "https://vm.example.test/oauth/callback", callbackPort: 8765 },
    accounts: {
      work: {},
      local: { oauth: { redirectUri: "http://127.0.0.1:9000/callback" } },
    },
  }
  const reg = await registerMcpAccounts(fake, manifest, options, pluginOptions(options))
  assert.deepEqual(reg.problems, [])
  assert.deepEqual(servers.get("tavily-work"), {
    type: "remote",
    url: "https://mcp.tavily.com/mcp/",
    oauth: { redirect_uri: "https://vm.example.test/oauth/callback", callback_port: 8765 },
    timeout: { execution: 900_000 },
  })
  assert.deepEqual(servers.get("tavily-local"), {
    type: "remote",
    url: "https://mcp.tavily.com/mcp/",
    oauth: { redirect_uri: "http://127.0.0.1:9000/callback" },
    timeout: { execution: 900_000 },
  })
  await reg.dispose()
})

test("a per-alias oauth override with an https redirectUri and no inherited callbackPort is refused", async () => {
  const { fake, servers } = context()
  const options = { accounts: { work: { oauth: { redirectUri: "https://vm.example.test/oauth/callback" } } } }
  await assert.rejects(
    () => registerMcpAccounts(fake, manifest, options, pluginOptions(options)),
    /OPTIONS_INVALID:.*callbackPort/,
  )
  assert.equal(servers.size, 0)
})
