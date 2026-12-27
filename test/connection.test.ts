/**
 * Connection display and truthful account scopes.
 *
 * The sidecar explains the two OAuth scope names OpenCode's MCP discovery saw advertised, and nothing more:
 * requested scopes show at review, granted scopes show only after a matching host observation, an unknown scope stays
 * verbatim, and a mismatched account or attempt fails without showing another account's access.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { parsePresentation, connectionPage, connectionView, type ConnectionTarget } from "@we-the-rebel-alliance/plugin-contract/presentation"
import { run, runtimeFor } from "./support/runtime.ts"

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { readonly capabilities: unknown }
const raw = JSON.parse(readFileSync(new URL("../presentation.v1.json", import.meta.url), "utf8")) as unknown
const presentation = parsePresentation(raw, pkg.capabilities)

const TARGET: ConnectionTarget = {
  host: "host:fixture",
  subject: "subject:fixture",
  workspace: "workspace:fixture",
  provider: "tavily",
  alias: "work",
  attempt: "attempt:1",
}

test("the presentation sidecar parses and explains only the two known OAuth scope names", () => {
  assert.equal(presentation.schemaVersion, 1)
  assert.deepEqual(presentation.provider, { id: "tavily", label: "Tavily" })
  const descriptions = presentation.connection?.scopeDescriptions ?? {}
  assert.deepEqual(Object.keys(descriptions).sort(), ["offline_access", "openid"])
  assert.match(descriptions["openid"] ?? "", /identity/i)
  assert.match(descriptions["offline_access"] ?? "", /refresh/i)
})

test("review shows requested scopes with the known descriptions and keeps an unknown scope verbatim", () => {
  const view = connectionView({ presentation, stage: "review", account: "work", scopes: ["openid", "offline_access", "team:unknown"] })
  assert.equal(view.stage, "review")
  assert.equal(view.provider, "Tavily")
  assert.equal(view.account, "work")
  assert.deepEqual(view.access, [
    { scope: "openid", description: "Confirms your Tavily account identity for the MCP sign-in." },
    { scope: "offline_access", description: "Lets OpenCode refresh this sign-in when the access token expires, without asking you again." },
    { scope: "team:unknown", description: "team:unknown" },
  ])
})

test("a connected view shows only the verified grant of a matching observation and fails a wrong account", () => {
  const withoutEvidence = connectionView({ presentation, stage: "connected", target: TARGET, scopes: ["openid", "offline_access"] })
  assert.equal(withoutEvidence.stage, "verifying")
  assert.deepEqual(withoutEvidence.access, [], "nothing is shown as granted before verification")

  const wrongAlias = connectionView({
    presentation,
    stage: "connected",
    target: TARGET,
    observation: { target: { ...TARGET, alias: "personal" }, state: "ready", grantedScopes: ["openid"] },
  })
  assert.equal(wrongAlias.stage, "failed", "a callback for another alias never confirms this attempt")
  assert.deepEqual(wrongAlias.access, [])

  const wrongAttempt = connectionView({
    presentation,
    stage: "connected",
    target: TARGET,
    observation: { target: { ...TARGET, attempt: "attempt:old" }, state: "ready", grantedScopes: ["openid"] },
  })
  assert.equal(wrongAttempt.stage, "failed")
  assert.deepEqual(wrongAttempt.access, [])

  const partial = connectionView({
    presentation,
    stage: "connected",
    target: TARGET,
    observation: { target: TARGET, state: "ready", grantedScopes: ["openid", "unexpected:extra"] },
  })
  assert.equal(partial.stage, "connected")
  assert.deepEqual(
    partial.access.map((entry) => entry.scope),
    ["openid", "unexpected:extra"],
    "only the scopes the host observed are shown, without inventing offline_access",
  )
})

test("probe makes no scope or verified identity claim", async () => {
  const answer = (await run(runtimeFor(), "probe", {}, "work")) as Record<string, unknown>
  assert.equal(Object.hasOwn(answer, "scopes"), false)
  assert.equal((answer.owner as Record<string, unknown>).verified, false)
  assert.equal(answer.trust, "untrusted")
})

test("neutral and alternate brand screens keep the host brand out of the neutral page", () => {
  const neutral = connectionPage({ presentation, stage: "review", scopes: ["openid", "offline_access"] })
  const alternate = connectionPage({
    presentation,
    stage: "review",
    scopes: ["openid", "offline_access"],
    brand: { name: "Alternate deployment", accent: "#3454bc" },
  })
  assert.ok(neutral.includes("Connect Tavily"))
  assert.ok(!neutral.includes("Alternate deployment"))
  assert.ok(alternate.includes("Alternate deployment"))
  assert.ok(alternate.includes("Confirms your Tavily account identity"))
  assert.ok(alternate.includes("Lets OpenCode refresh this sign-in"))
})
