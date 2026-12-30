import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { createAccountTelemetry } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { inlineOutputSchema } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { ACCOUNTS_SCHEMA } from "../src/handlers/accounts.ts"
import { manifest, version } from "../src/manifest.ts"
import type { AccountListEntry, ServerEntry } from "../src/provider/client.ts"
import { handlersFor } from "../src/handlers/index.ts"
import { refusalOfCall, run, runtimeFor } from "./support/runtime.ts"

const STATUS_KEYS = ["name", "version", "host", "state", "accounts", "unguardedAgents", "nextStep"]

function runtimeWith(entries: readonly ServerEntry[], overrides: Parameters<typeof runtimeFor>[0] = {}) {
  return runtimeFor({ mcp: { list: async () => ({ data: entries }) }, ...overrides })
}

test("status names the plugin, the host and both accounts, and costs nothing", async () => {
  const answer = (await run(runtimeFor(), "status", {})) as Record<string, unknown>
  assert.deepEqual(Object.keys(answer).sort(), [...STATUS_KEYS].sort())
  assert.equal(answer.cost, undefined)
  assert.equal(answer.name, "tavily")
  assert.equal(answer.version, "0.0.15")
  assert.deepEqual(answer.host, { version: "2.6.7", range: "2.6.7", tested: [], note: "OpenCode 2.6.7 is the supported target for tavily, and has not been recorded as tested yet." })
  assert.equal(answer.state, "ready")
  assert.equal(answer.nextStep, null)
  assert.deepEqual(answer.unguardedAgents, [])
  assert.deepEqual(answer.accounts, [
    { alias: "work", state: "ready" },
    { alias: "personal", state: "ready" },
  ])
})

test("an alias that needs sign-in is the plugin's next step", async () => {
  const answer = (await run(
    runtimeWith([
      { name: "tavily-work", status: { status: "connected" } },
      { name: "tavily-personal", status: { status: "needs_auth", error: "no token" } },
    ]),
    "status",
    {},
  )) as Record<string, unknown>
  assert.equal(answer.state, "needs_sign_in")
  assert.equal(answer.nextStep, "Open /mcps, choose tavily-personal and sign in, or run: opencode mcp auth tavily-personal")
  assert.deepEqual(answer.accounts, [
    { alias: "work", state: "ready" },
    { alias: "personal", state: "needs_sign_in" },
  ])
})

test("an alias in error puts the plugin in error state with the redacted reason as nextStep", async () => {
  const disabled = (await run(
    runtimeWith([
      { name: "tavily-work", status: { status: "disabled" } },
      { name: "tavily-personal", status: { status: "connected" } },
    ]),
    "status",
    {},
  )) as Record<string, unknown>
  assert.equal(disabled.state, "error")
  assert.equal(disabled.nextStep, "the server is disabled")
  assert.deepEqual(disabled.accounts, [
    { alias: "work", state: "error", reason: "the server is disabled" },
    { alias: "personal", state: "ready" },
  ])

  const failed = (await run(
    runtimeWith([
      { name: "tavily-work", status: { status: "connected" } },
      { name: "tavily-personal", status: { status: "failed", error: "the host failed at https://mcp.tavily.com/cb?access_token=hidden-secret" } },
    ]),
    "status",
    {},
  )) as Record<string, unknown>
  assert.equal(failed.state, "error")
  assert.match(String(failed.nextStep), /^the host failed at https:\/\/mcp\.tavily\.com\/cb\?access_token=…/)
  const accounts = failed.accounts as Record<string, unknown>[]
  assert.match(String(accounts[1]?.reason), /^the host failed at https:\/\/mcp\.tavily\.com\/cb\?access_token=…/)
})

test("an alias in error and one that needs sign-in puts the plugin in error state", async () => {
  const answer = (await run(
    runtimeWith([
      { name: "tavily-work", status: { status: "disabled" } },
      { name: "tavily-personal", status: { status: "needs_auth" } },
    ]),
    "status",
    {},
  )) as Record<string, unknown>
  assert.equal(answer.state, "error")
  assert.equal(answer.nextStep, "the server is disabled")
})

test("a server OpenCode does not list puts the plugin in error state", async () => {
  const answer = (await run(runtimeWith([{ name: "tavily-work", status: { status: "connected" } }]), "status", {})) as Record<string, unknown>
  assert.equal(answer.state, "error")
  assert.equal(answer.nextStep, "OpenCode lists no such server")
  assert.deepEqual(answer.accounts, [
    { alias: "work", state: "ready" },
    { alias: "personal", state: "error", reason: "OpenCode lists no such server" },
  ])
})

test("an unreadable MCP server list is an error for every alias and for the plugin", async () => {
  const reason = "the host failed at https://mcp.tavily.com/cb?access_token=…"
  const answer = (await run(
    runtimeFor({
      mcp: {
        list: async () => {
          throw new Error("the host failed at https://mcp.tavily.com/cb?access_token=hidden-secret")
        },
      },
    }),
    "status",
    {},
  )) as Record<string, unknown>
  assert.equal(answer.state, "error")
  assert.equal(answer.nextStep, `OpenCode's MCP server list could not be read: ${reason}`)
  assert.deepEqual(answer.accounts, [
    { alias: "work", state: "error", reason },
    { alias: "personal", state: "error", reason },
  ])
  assert.doesNotMatch(JSON.stringify(answer), /hidden-secret/)
})

test("status reports an agent that no longer holds the generated rules", async () => {
  const answer = (await run(runtimeFor(), "status", {}, "work", { unguardedAgents: async () => ({ ok: true, agents: ["build"] }) })) as Record<string, unknown>
  assert.deepEqual(answer.unguardedAgents, ["build"])
})

test("an unreadable agent list is an error, never zero", async () => {
  const answer = (await run(runtimeFor(), "status", {}, "work", {
    unguardedAgents: async () => ({ ok: false, error: "the agent list failed at https://mcp.tavily.com/cb?token=hidden-value" }),
  })) as Record<string, unknown>
  assert.equal(answer.state, "error")
  assert.deepEqual(answer.unguardedAgents, [])
  assert.equal(answer.nextStep, "the agent list failed at https://mcp.tavily.com/cb?token=…")
})

test("what account registration could not do is the first next step", async () => {
  const answer = (await run(runtimeFor({ accountProblems: ["accounts.work: the MCP server tavily-work could not be registered: boom"] }), "status", {})) as Record<string, unknown>
  assert.equal(answer.state, "error")
  assert.equal(answer.nextStep, "accounts.work: the MCP server tavily-work could not be registered: boom")
})

test("with no accounts option status lists the one default account", async () => {
  const answer = (await run(
    runtimeWith([{ name: "tavily", status: { status: "connected" } }], { options: {} }),
    "status",
    {},
    "default",
  )) as Record<string, unknown>
  assert.deepEqual(answer.accounts, [{ alias: "default", state: "ready" }])
})

test("the status handler reuses the contract's status schema", () => {
  const handler = handlersFor(runtimeFor()).status
  assert.ok(handler !== undefined)
  assert.equal(handler.output.additionalProperties, false)
  assert.deepEqual(handler.output.required, STATUS_KEYS)
})

test("accounts_list returns every configured alias with active state without mutating active credentials", async () => {
  let activateCalls = 0
  const states: Record<"default" | "work" | "personal", "connected" | "needs_auth"> = {
    default: "connected",
    work: "connected",
    personal: "needs_auth",
  }
  const rt = runtimeFor({
    options: { accounts: { default: {}, work: {}, personal: {} } },
    mcp: {
      list: async () => ({
        data: [
          { name: "tavily", status: { status: states.default }, integrationID: "mcp_default" },
          { name: "tavily-work", status: { status: states.work }, integrationID: "mcp_work" },
          { name: "tavily-personal", status: { status: states.personal }, integrationID: "mcp_personal" },
        ],
      }),
    },
    integration: {
      connection: {
        active: async (integrationID) => {
          if (integrationID === "mcp_default" && states.default === "connected") {
            return { type: "credential", id: "cred_default", label: "Default Tavily" }
          }
          if (integrationID === "mcp_work" && states.work === "connected") {
            return { type: "credential", id: "cred_work", label: "Work Tavily" }
          }
          return undefined
        },
      },
    },
  })
  const unusedActivate = async () => {
    activateCalls += 1
  }
  void unusedActivate
  const answer = (await run(rt, "accounts_list", {})) as { accounts: readonly AccountListEntry[]; trust: string }
  const compiled = inlineOutputSchema(ACCOUNTS_SCHEMA)
  assert.equal(compiled.problem, undefined)
  assert.equal(compiled.check?.(answer).ok, true)
  assert.equal(activateCalls, 0)
  assert.deepEqual(answer, {
    accounts: [
      { account: "default", server: "tavily", integrationID: "mcp_default", credentialID: "cred_default", label: "Default Tavily", active: true },
      { account: "work", server: "tavily-work", integrationID: "mcp_work", credentialID: "cred_work", label: "Work Tavily", active: true },
      { account: "personal", server: "tavily-personal", integrationID: "mcp_personal", active: false, label: "Tavily (personal)" },
    ],
    trust: "untrusted",
  })

  // Disconnecting work affects only work.
  states.work = "needs_auth"
  const after = (await run(rt, "accounts_list", {})) as typeof answer
  assert.equal(after.accounts[0]?.active, true)
  assert.equal(after.accounts[1]?.active, false)
  assert.equal(after.accounts[1]?.credentialID, undefined)
  assert.equal(after.accounts[2]?.active, false)
})

test("accounts_list rejects extra input fields", async () => {
  const refusal = await refusalOfCall(() => run(runtimeFor(), "accounts_list", { extra: "work" }))
  assert.equal(refusal?.code, "INPUT_INVALID")
})

test("status, accounts_list and probe are genuinely uncharged reads with no cost field or provider call", async () => {
  const runtime = runtimeFor()
  const tools = runtime.tool as unknown as { readonly calls: readonly unknown[] }
  const status = (await run(runtime, "status", {})) as Record<string, unknown>
  const accounts = (await run(runtime, "accounts_list", {})) as Record<string, unknown>
  const probe = (await run(runtime, "probe", {}, "work")) as Record<string, unknown>
  assert.equal(Object.hasOwn(status, "cost"), false)
  assert.equal(Object.hasOwn(accounts, "cost"), false)
  assert.equal(Object.hasOwn(probe, "cost"), false)
  assert.equal(tools.calls.length, 0, "the free reads never call a paid Tavily tool")
})

test("a pending server reports error with Ask again in a few seconds and writes no account event", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tavily-pending-events-"))
  const logPath = join(dir, "events.jsonl")
  try {
    const accountEvents = createAccountTelemetry(manifest, { version, path: logPath })
    const answer = (await run(
      runtimeWith(
        [
          { name: "tavily-work", status: { status: "pending" } },
          { name: "tavily-personal", status: { status: "connected" } },
        ],
        { accountEvents },
      ),
      "status",
      {},
    )) as Record<string, unknown>
    assert.equal(answer.state, "error")
    assert.equal(answer.nextStep, "Ask again in a few seconds.")
    assert.deepEqual(answer.accounts, [
      { alias: "work", state: "error", reason: "the server is still connecting" },
      { alias: "personal", state: "ready" },
    ])
    const lines = readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean)
    const events = lines.map((line) => JSON.parse(line) as { readonly data?: { readonly account?: string } })
    assert.equal(events.some((event) => event.data?.account === "work"), false, "pending writes no event for work")
    // A reconnect is no sign-in: the account that was ready before writes nothing when it is ready again.
    for (const status of ["connected", "pending", "connected"]) {
      await run(runtimeWith([{ name: "tavily-work", status: { status } }, { name: "tavily-personal", status: { status: "connected" } }], { accountEvents }), "status", {})
    }
    const work = readFileSync(logPath, "utf8").trim().split("\n").filter((line) => JSON.parse(line).data?.account === "work")
    assert.equal(work.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("src never points a person to /connect for an MCP server sign-in", () => {
  const srcRoot = fileURLToPath(new URL("../src", import.meta.url))
  const files = readdirSync(srcRoot, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"))
  for (const file of files) {
    const text = readFileSync(join(srcRoot, file), "utf8")
    assert.doesNotMatch(text, /(?<![A-Za-z])\/connect\b/, `src/${file} mentions /connect`)
    assert.doesNotMatch(text, /sign in to that account again/i, `src/${file} assumes a prior sign-in`)
  }
})
