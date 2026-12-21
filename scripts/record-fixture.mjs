// Rewrites fixtures/conformance.json from the plugin's synthetic two-alias runtime.
//
//   npm run fixtures
//
// There is no live Tavily account on this machine, so nothing here is a live capture: the aliases `work` and
// `personal` are invented, both MCP servers answer `connected` from an in-memory list, and every Tavily tool answers a
// synthetic result from an in-memory tool list. The fixture says so in its `$comment`. `plugin-kit record --check`
// redacts and checks it like any recording.
//
// accounts.cursors is empty because the plugin has no cursor-bearing read: it declares no source. That is an honest
// gap against the kit's accounts checks, not a missing recording, and it is reported as a contract issue.
//
// Every spend action is recorded twice: the preview that answers its plan, and the commit that runs it, so the fixture
// shows both halves of the confirm-then-commit flow. The grants are one valid grant and #40's four refusals, signed by a
// fresh key this script generates and never writes anywhere: the fixture carries the public key and the signed cases.
import { generateKeyPairSync } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { accountsOf, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { manifest, packageName } from "../src/manifest.ts"
import { ACTIONS } from "../src/handlers/actions.ts"
import { handlersFor } from "../src/handlers/index.ts"
import { OPTIONS, run, runtimeFor } from "../test/support/runtime.ts"

const plan = accountsOf(manifest, OPTIONS)
if (!plan.ok) throw new Error(`the fixture's options do not validate: ${plan.problems.join("; ")}`)
const aliases = plan.value.accounts.map((account) => account.alias)

function codeOf(resolved) {
  if (resolved.ok) throw new Error("the account resolved, and this case needs a refusal")
  return resolved.code
}

const required = codeOf(resolveAccount(plan.value.accounts, {}))
const unknown = codeOf(resolveAccount(plan.value.accounts, { account: "nobodyhere" }))
if (required !== "ACCOUNT_REQUIRED" || unknown !== "ACCOUNT_UNKNOWN") {
  throw new Error(`the account cases answer ${required} and ${unknown}, not ACCOUNT_REQUIRED and ACCOUNT_UNKNOWN`)
}

// Drive probe and status through the real handler table, so the recording is what the plugin answers.
for (const alias of aliases) {
  const answer = await run(runtimeFor(), "probe", {}, alias)
  if (answer?.trust !== "untrusted" || answer?.owner?.verified !== false) throw new Error(`probe for ${alias} is not an untrusted, unverified connection identity`)
}
const status = await run(runtimeFor(), "status", {})

/** One replayable input per action, so every preview answers a plan the commit can run. */
const ACTION_INPUTS = {
  "tavily.search": { query: "OpenCode plugin contract", max_results: 5, search_depth: "basic" },
  "tavily.extract": { urls: ["https://example.com/page"], extract_depth: "basic" },
  "tavily.map": { url: "https://example.com/", limit: 20 },
  "tavily.crawl": { url: "https://example.com/", limit: 10, instructions: "Only the changelog pages" },
  "tavily.research": { input: "Compare the plugin contract versions.", model: "mini" },
}

// One preview and one commit per action, through the handlers, with the synthetic tool list answering each tool.
const actions = []
const inputs = {}
for (const action of ACTIONS) {
  const input = ACTION_INPUTS[action.id]
  if (input === undefined) throw new Error(`no recorded input for ${action.id}`)
  const runtime = runtimeFor()
  const table = handlersFor(runtime)
  const preview = await table[action.plan].run(input, {
    sessionID: "ses_fixture",
    agent: "build",
    messageID: "msg_fixture",
    id: "call_fixture",
    signal: new AbortController().signal,
    progress: async () => undefined,
    account: "work",
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    bus: { name: "tavily", emit: async () => ({ ok: true }) },
    unguardedAgents: async () => ({ ok: true, agents: [] }),
    door: "tool",
  })
  const commit = await table[action.commit].run(
    { planId: "plan_fixture" },
    {
      sessionID: "ses_fixture",
      agent: "build",
      messageID: "msg_fixture",
      id: "call_fixture_commit",
      signal: new AbortController().signal,
      progress: async () => undefined,
      account: "work",
      traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      bus: { name: "tavily", emit: async () => ({ ok: true }) },
      unguardedAgents: async () => ({ ok: true, agents: [] }),
      plan: { ...preview, planId: "plan_fixture" },
      door: "tool",
    },
  )
  actions.push({
    id: action.id,
    preview: { answer: { output: preview.output, reaches: preview.reaches, changes: preview.changes, cost: preview.cost, trust: preview.trust } },
    commit: { answer: commit },
  })
  inputs[action.plan] = input
}

/** A fresh host key for this recording, never committed: the fixture carries the public key and the signed cases only. */
const { privateKey: key, publicKey } = generateKeyPairSync("ed25519")
const publicPem = publicKey.export({ type: "spki", format: "pem" })
const grantAction = ACTIONS[0]
if (grantAction === undefined) throw new Error("the manifest declares no action to sign a grant for")
const grantInput = ACTION_INPUTS[grantAction.id]
const audience = packageName
const consumer = "consumer:fixture"
const hash = manifestHash(manifest)
const now = 1800000000
const base = { key, kid: "host_2026_12", audience, consumer, capability: grantAction.commit, account: "work", act: grantAction.id, manifest: hash, cfm: true }
const token = signGrant({ ...base, input: grantInput, iat: now - 5, exp: now + 55, jti: "tavily_valid_1" })
const request = {
  act: grantAction.id,
  actions: { [grantAction.id]: "required" },
  audience,
  consumer,
  capability: grantAction.commit,
  account: "work",
  scope: {},
  manifest: hash,
  now,
}
const grants = {
  publicKey: publicPem,
  cases: [
    { name: "valid", token, input: grantInput, request, store: { used: [] }, expect: { ok: true } },
    {
      name: "wrong audience",
      token: signGrant({ ...base, audience: "@we-the-rebel-alliance/other-plugin", input: grantInput, iat: now - 5, exp: now + 55, jti: "tavily_wrong_aud_1" }),
      input: grantInput,
      request,
      store: { used: [] },
      expect: { ok: false, code: "GRANT_AUDIENCE_MISMATCH" },
    },
    {
      name: "replayed",
      token,
      input: grantInput,
      request,
      store: { used: ["tavily_valid_1"] },
      expect: { ok: false, code: "GRANT_REPLAYED" },
    },
    {
      name: "expired",
      token: signGrant({ ...base, input: grantInput, iat: 1799999000, exp: 1799999060, jti: "tavily_expired_1" }),
      input: grantInput,
      request,
      store: { used: [] },
      expect: { ok: false, code: "GRANT_EXPIRED" },
    },
    {
      name: "digest mismatch",
      token: signGrant({ ...base, input: { ...grantInput, query: "Another query" }, iat: now - 5, exp: now + 55, jti: "tavily_digest_1" }),
      input: grantInput,
      request,
      store: { used: [] },
      expect: { ok: false, code: "GRANT_DIGEST_MISMATCH" },
    },
  ],
}

// The RPC confirmation cases are held from an earlier recording: they are not rebuilt here.
const heldRpc = (() => {
  try {
    const previous = JSON.parse(readFileSync("fixtures/conformance.json", "utf8"))
    return { inputs, ...(previous.rpc?.calls === undefined ? {} : { calls: previous.rpc.calls }) }
  } catch {
    return { inputs }
  }
})()

const fixture = {
  $comment:
    "Recorded from the plugin's synthetic two-alias runtime through its own handlers; the provider answers are synthetic, not a live Tavily recording. The aliases work and personal are invented, both MCP servers answer connected from an in-memory list, and every Tavily tool answers a synthetic result from an in-memory tool list, so no credit was spent. accounts.real: true means the conformance kit runs the two-account cases against the real host, not that a provider was read. accounts.cursors is empty because the plugin has no cursor-bearing read (it declares no source), which is a known gap the kit reports rather than something a fixture can invent. The grants are signed by a key this script generated and discarded: the fixture carries the public key and the five cases only.",
  plugin: packageName,
  namespace: manifest.plugin.summary,
  accounts: {
    real: true,
    aliases,
    required: { method: "probe", code: required },
    unknown: { method: "probe", account: "nobodyhere", code: unknown },
    cursors: [],
  },
  actions,
  grants,
  rpc: heldRpc,
  events: { emitted: [], status },
}

mkdirSync("fixtures", { recursive: true })
writeFileSync("fixtures/conformance.json", `${JSON.stringify(fixture, null, 2)}\n`)
console.log(`recorded fixtures/conformance.json for ${packageName}: ${aliases.join(", ")}, ${actions.length} actions, status ${status.state}`)
