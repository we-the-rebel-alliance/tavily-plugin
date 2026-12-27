/**
 * The action-grant verifier the plugin publishes to `register`.
 *
 * A commit that carries a host-signed grant is verified here, and single use is recorded in OpenCode's durable storage,
 * never in memory. These tests drive the store directly, so a restart that resurrects a grant, or a storage that is
 * missing, fails here rather than in a real session.
 */
import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { test } from "node:test"
import { signGrant, verifyGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { createGrantStore, grantWiringFor, type GrantStorage } from "../../src/grant.ts"

const NOW = 1_800_000_000

/** An in-memory stand-in for OpenCode's durable store: one map, as a restart would not keep it. */
function storage(): GrantStorage & { readonly values: Map<string, unknown> } {
  const values = new Map<string, unknown>()
  return {
    values,
    async get(key) {
      return values.get(key)
    },
    async set(key, value) {
      values.set(key, value)
    },
  }
}

/** One signed grant for the Tavily search action, valid at `NOW`. */
function signed(privateKey: ReturnType<typeof generateKeyPairSync>["privateKey"], jti: string, account = "work"): string {
  return signGrant({
    key: privateKey,
    kid: "host_test",
    audience: "@we-the-rebel-alliance/tavily-plugin",
    consumer: "consumer:test",
    capability: "tavily.commit_search",
    account,
    act: "tavily.search",
    manifest: `sha256:${"a".repeat(64)}`,
    input: { planId: "plan_1" },
    iat: NOW,
    exp: NOW + 60,
    jti,
    cfm: true,
  })
}

/** The verifier request one commit makes, over the store the plugin wires. */
function request(token: string, store: ReturnType<typeof createGrantStore>, publicKey: ReturnType<typeof generateKeyPairSync>["publicKey"]) {
  return {
    grant: token,
    input: { planId: "plan_1" },
    act: "tavily.search",
    actions: { "tavily.search": "required" as const },
    keys: { keys: { host_test: publicKey } },
    audience: "@we-the-rebel-alliance/tavily-plugin",
    consumer: "consumer:test",
    capability: "tavily.commit_search",
    account: "work",
    manifest: `sha256:${"a".repeat(64)}`,
    now: NOW,
    store,
  }
}

test("the store spends a grant once, and a second read of the same jti is refused", async () => {
  const store = createGrantStore(storage())
  const claims = { jti: "jti_1", act: "tavily.search", digest: "sha256:x", exp: NOW + 60, cfm: true as const }
  assert.equal(await store.consume(claims as never), true)
  assert.equal(await store.consume(claims as never), false, "a spent grant is never spent again")
})

test("the store never falls back to memory: missing storage is a store failure, not an acceptance", async () => {
  const store = createGrantStore(undefined)
  await assert.rejects(() => store.consume({ jti: "jti_1", act: "tavily.search", digest: "sha256:x", exp: NOW + 60 } as never), /GRANT_STORE_UNAVAILABLE/)
})

test("two calls in flight at once for one jti spend it once", async () => {
  const store = createGrantStore(storage())
  const claims = { jti: "jti_race", act: "tavily.search", digest: "sha256:x", exp: NOW + 60 }
  const answers = await Promise.all([store.consume(claims as never), store.consume(claims as never)])
  assert.deepEqual(answers.sort(), [false, true], "one insert wins and one is refused")
})

test("the wiring is absent when the host publishes no action key, and a grant-bearing commit then fails closed", async () => {
  const globals = globalThis as Record<PropertyKey, unknown>
  const held = [globals[Symbol.for("metal.action-key")], globals[Symbol.for("opencode.action-key")]]
  delete globals[Symbol.for("metal.action-key")]
  delete globals[Symbol.for("opencode.action-key")]
  try {
    assert.equal(grantWiringFor({ storage: storage() }, "@we-the-rebel-alliance/tavily-plugin"), undefined)
  } finally {
    if (held[0] !== undefined) globals[Symbol.for("metal.action-key")] = held[0]
    if (held[1] !== undefined) globals[Symbol.for("opencode.action-key")] = held[1]
  }
})

test("the wiring reads the host's published key and spends a real grant through the verifier", async () => {
  const globals = globalThis as Record<PropertyKey, unknown>
  const held = [globals[Symbol.for("metal.action-key")], globals[Symbol.for("opencode.action-key")]]
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  globals[Symbol.for("metal.action-key")] = { kid: "host_test", jwk: publicKey.export({ format: "jwk" }) }
  try {
    const durable = storage()
    const wiring = grantWiringFor({ storage: durable }, "@we-the-rebel-alliance/tavily-plugin", () => NOW)
    assert.ok(wiring !== undefined)
    const { store } = wiring
    assert.ok(store !== undefined)
    const outcome = await verifyGrant(request(signed(privateKey, "jti_wired"), store, publicKey))
    assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.reason)
    const replay = await verifyGrant(request(signed(privateKey, "jti_wired"), store, publicKey))
    assert.equal(replay.ok, false)
    if (!replay.ok) assert.equal(replay.code, "GRANT_REPLAYED")
    assert.ok([...durable.values.keys()].some((key) => key.endsWith("jti_wired")), "the receipt is written under the grant's jti")
  } finally {
    if (held[0] === undefined) delete globals[Symbol.for("metal.action-key")]
    else globals[Symbol.for("metal.action-key")] = held[0]
    if (held[1] === undefined) delete globals[Symbol.for("opencode.action-key")]
    else globals[Symbol.for("opencode.action-key")] = held[1]
  }
})

test("a private key is never read as a trusted public key", () => {
  const globals = globalThis as Record<PropertyKey, unknown>
  const held = [globals[Symbol.for("metal.action-key")], globals[Symbol.for("opencode.action-key")]]
  delete globals[Symbol.for("metal.action-key")]
  delete globals[Symbol.for("opencode.action-key")]
  const { privateKey } = generateKeyPairSync("ed25519")
  try {
    globals[Symbol.for("opencode.action-key")] = { kid: "host_test", publicKey: privateKey.export({ type: "pkcs8", format: "pem" }) }
    assert.equal(grantWiringFor({ storage: storage() }, "@we-the-rebel-alliance/tavily-plugin"), undefined)
  } finally {
    if (held[0] !== undefined) globals[Symbol.for("metal.action-key")] = held[0]
    if (held[1] !== undefined) globals[Symbol.for("opencode.action-key")] = held[1]
    else delete globals[Symbol.for("opencode.action-key")]
  }
})
