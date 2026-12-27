import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { accountsOf, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { verifyGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifest, packageName } from "../src/manifest.ts"
import { ACTIONS } from "../src/handlers/actions.ts"
import { OPTIONS, run, runtimeFor } from "./support/runtime.ts"

interface Party {
  readonly id: string
  readonly label?: string
}

interface Fixture {
  readonly $comment: string
  readonly plugin: string
  readonly namespace: string
  readonly accounts: {
    readonly real: boolean
    readonly aliases: readonly string[]
    readonly required: { readonly method: string; readonly code: string }
    readonly unknown: { readonly method: string; readonly account: string; readonly code: string }
    readonly cursors: readonly unknown[]
  }
  readonly actions: readonly {
    readonly id: string
    readonly preview: {
      readonly answer: {
        readonly output: Record<string, unknown> & {
          readonly credit_cost: {
            readonly kind: string
            readonly unit: string
            readonly maxCredits: number
            readonly price: { readonly status: string; readonly usdPerCredit: null }
            readonly schedule: { readonly status: string; readonly source: null; readonly retrievedOn: null }
            readonly summary: string
          }
        }
        readonly reaches: readonly Party[]
        readonly changes: readonly string[]
        readonly cost: { readonly kind: "unknown"; readonly unit: "credits"; readonly limit: number; readonly note: string }
        readonly trust: string
      }
    }
    readonly commit: { readonly answer: { readonly output: { readonly usage: { readonly credits: number; readonly maxCredits: number; readonly hostSettlement: string }; readonly [key: string]: unknown }; readonly trust: string } }
  }[]
  readonly grants: {
    readonly publicKey: string
    readonly cases: readonly {
      readonly name: string
      readonly token: string
      readonly input: unknown
      readonly request: Record<string, unknown>
      readonly store: { readonly used: readonly string[] }
      readonly expect: { readonly ok: boolean; readonly code?: string }
    }[]
  }
  readonly rpc: { readonly inputs: Readonly<Record<string, Readonly<Record<string, unknown>>>> }
  readonly events: { readonly emitted: readonly string[]; readonly status: unknown }
}

const fixture = JSON.parse(readFileSync(new URL("../fixtures/conformance.json", import.meta.url), "utf8")) as Fixture

test("the fixture was recorded for this package from the synthetic two-alias runtime", () => {
  assert.equal(fixture.plugin, packageName)
  assert.equal(fixture.namespace, manifest.plugin.summary)
  assert.equal(fixture.accounts.real, true)
  assert.deepEqual(fixture.accounts.aliases, ["work", "personal"])
  assert.match(fixture.$comment, /not a live Tavily recording/)
  assert.match(fixture.$comment, /invented/)
  assert.match(fixture.$comment, /synthetic result/)
})

test("the recorded account cases are what the contract's resolver answers", () => {
  const plan = accountsOf(manifest, OPTIONS)
  assert.equal(plan.ok, true)
  if (!plan.ok) return
  const required = resolveAccount(plan.value.accounts, {})
  assert.equal(required.ok, false)
  if (required.ok) return
  assert.equal(required.code, fixture.accounts.required.code)
  assert.equal(fixture.accounts.required.method, "probe")
  const unknown = resolveAccount(plan.value.accounts, { account: fixture.accounts.unknown.account })
  assert.equal(unknown.ok, false)
  if (unknown.ok) return
  assert.equal(unknown.code, fixture.accounts.unknown.code)
  assert.equal(fixture.accounts.unknown.method, "probe")
})

test("the recorded status is what the status handler answers today", async () => {
  assert.deepEqual(await run(runtimeFor(), "status", {}), fixture.events.status)
})

test("probe answers for every recorded alias from the server the runtime lists", async () => {
  for (const [index, alias] of fixture.accounts.aliases.entries()) {
    const answer = (await run(runtimeFor(), "probe", {}, alias)) as Record<string, unknown>
    assert.equal(answer.account, alias)
    assert.equal(answer.trust, "untrusted")
    assert.deepEqual(answer.owner, {
      id: `mcp:tavily-${alias}`,
      label: `Tavily (${alias})`,
      verified: false,
    })
    const recorded = (fixture.events.status as { accounts: { alias: string }[] }).accounts[index]
    assert.equal(recorded?.alias, alias)
  }
})

test("every declared action is recorded, with a preview and a commit", () => {
  assert.deepEqual(
    fixture.actions.map((entry) => entry.id),
    ACTIONS.map((action) => action.id),
  )
  for (const entry of fixture.actions) {
    assert.equal(entry.preview.answer.trust, "untrusted")
    assert.ok(entry.preview.answer.changes.length > 0)
    assert.ok(entry.preview.answer.changes.every((line) => line.length <= 500))
    assert.ok(entry.preview.answer.reaches.length > 0)
    assert.equal(entry.preview.answer.output.credit_cost.kind, "provider-credits")
    assert.equal(entry.preview.answer.output.credit_cost.unit, "credits")
    assert.ok(Number.isInteger(entry.preview.answer.output.credit_cost.maxCredits) && entry.preview.answer.output.credit_cost.maxCredits >= 1)
    assert.equal(entry.preview.answer.output.credit_cost.price.status, "unknown")
    assert.equal(entry.preview.answer.output.credit_cost.price.usdPerCredit, null)
    assert.equal(entry.preview.answer.output.credit_cost.schedule.status, "unverified")
    assert.equal(entry.preview.answer.output.credit_cost.schedule.source, null)
    assert.equal(entry.preview.answer.output.credit_cost.schedule.retrievedOn, null)
    assert.ok(entry.preview.answer.output.credit_cost.summary.length > 0)
    assert.equal(entry.preview.answer.output["account"], "work")
    assert.equal(entry.commit.answer.trust, "untrusted")
    assert.notEqual(entry.commit.answer.output["result"], undefined)
    assert.equal(entry.commit.answer.output.usage.maxCredits, entry.preview.answer.output.credit_cost.maxCredits)
    assert.equal(entry.commit.answer.output.usage.hostSettlement, "not-claimed")
    assert.ok(entry.commit.answer.output.usage.credits >= 0 && entry.commit.answer.output.usage.credits <= entry.preview.answer.output.credit_cost.maxCredits)
  }
})

test("every recorded action replays through its handlers, preview and commit alike", async () => {
  for (const action of ACTIONS) {
    const input = fixture.rpc.inputs[action.plan]
    assert.ok(input !== undefined, `${action.plan} records an input`)
    const runtime = runtimeFor()
    const preview = (await run(runtime, action.plan as "plan_search", input, "work")) as {
      method: string
      output: Record<string, unknown>
      reaches: readonly Party[]
      changes: readonly string[]
      cost: unknown
      trust: string
    }
    const recorded = fixture.actions.find((entry) => entry.id === action.id)
    assert.ok(recorded !== undefined)
    assert.equal(preview.method, action.commit)
    assert.equal(preview.output["account"], recorded.preview.answer.output["account"])
    assert.equal(preview.output["tool"], recorded.preview.answer.output["tool"])
    assert.deepEqual(preview.output["input"], recorded.preview.answer.output["input"])
    assert.deepEqual(preview.changes, recorded.preview.answer.changes)
    assert.deepEqual(preview.output["credit_cost"], recorded.preview.answer.output["credit_cost"])
    assert.deepEqual(preview.cost, recorded.preview.answer.cost)
    const tools = runtime.tool as unknown as { readonly calls: readonly unknown[] }
    assert.equal(tools.calls.length, 0, `${action.id}'s preview spends nothing`)
    const committed = (await run(runtime, action.commit as "commit_search", { planId: "plan_replay" }, "work", { plan: { ...preview, planId: "plan_replay" } })) as {
      output: Record<string, unknown>
      trust: string
    }
    assert.equal(tools.calls.length, 1, `${action.id}'s commit runs its tool once`)
    assert.equal(committed.trust, "untrusted")
    assert.deepEqual(committed.output["input"], recorded.commit.answer.output["input"])
    assert.deepEqual(committed.output["result"], recorded.commit.answer.output["result"])
    assert.deepEqual(committed.output["usage"], recorded.commit.answer.output.usage)
  }
})

test("the recorded grant proves one valid grant and the contract's four refusals", async () => {
  assert.match(fixture.grants.publicKey, /^-----BEGIN PUBLIC KEY-----/)
  assert.deepEqual(
    fixture.grants.cases.map((entry) => entry.name),
    ["valid", "wrong audience", "replayed", "expired", "digest mismatch"],
  )
  for (const entry of fixture.grants.cases) {
    const used = new Set(entry.store.used)
    const outcome = await verifyGrant({
      ...(entry.request as unknown as Parameters<typeof verifyGrant>[0]),
      grant: entry.token,
      input: entry.input,
      keys: { keys: { host_2026_12: fixture.grants.publicKey } },
      store: {
        async consume(claims: { readonly jti: string }) {
          if (used.has(claims.jti)) return false
          used.add(claims.jti)
          return true
        },
      },
    })
    if (entry.expect.ok) assert.equal(outcome.ok, true, entry.name)
    else assert.equal(outcome.ok ? undefined : outcome.code, entry.expect.code, entry.name)
  }
})

test("the fixture records no bus event and no cursor case", () => {
  assert.deepEqual(fixture.events.emitted, [])
  // No cursor-bearing read exists, so an honest fixture cannot record one; the kit's accounts.cursors finding is
  // reported as a contract issue rather than hidden with an invented case.
  assert.deepEqual(fixture.accounts.cursors, [])
})
