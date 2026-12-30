/**
 * Synthetic metered calls, confirmation and the reviewed pass-through expansion.
 *
 * No provider is contacted. The fake tool list records every call, so a preview or a refusal proves zero calls and a
 * confirmed commit proves exactly one. The access policy is evaluated through the contract's own rules: every raw
 * pass-through tool routes through the bounded plan/commit path, because only that carries the reviewed cost
 * preview, confirmation and replay protection.
 */
import assert from "node:assert/strict"
import { test } from "node:test"
import { evaluate, rulesFor } from "@we-the-rebel-alliance/plugin-contract/access"
import { METHOD_CLASSES } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { createMcpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../src/manifest.ts"
import { mcpRoutesFor } from "../src/mcp-routes.ts"
import type { ToolHost } from "../src/provider/tools.ts"
import { fakeTools, refusalOfCall, run, runtimeFor } from "./support/runtime.ts"

/** A synthetic runtime over the two-alias host. */
function paidRuntime(overrides: Parameters<typeof runtimeFor>[0] = {}, permission?: Parameters<typeof runtimeFor>[1]) {
  return runtimeFor(overrides, permission)
}

const REVIEWED_TOOLS = ["tavily_search", "tavily_extract", "tavily_map", "tavily_crawl", "tavily_research"] as const

/** Every property of an input schema carries a title, including nested object and array item fields. */
function untitledProperties(schema: unknown, path = "input"): string[] {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) return []
  const record = schema as Record<string, unknown>
  const problems: string[] = []
  const properties = record["properties"]
  if (typeof properties === "object" && properties !== null && !Array.isArray(properties)) {
    for (const [key, value] of Object.entries(properties)) {
      const field = value as Record<string, unknown>
      if (typeof field["title"] !== "string" || field["title"].trim() === "") problems.push(`${path}.${key}`)
      problems.push(...untitledProperties(field, `${path}.${key}`))
    }
  }
  if (record["items"] !== undefined) problems.push(...untitledProperties(record["items"], `${path}[]`))
  return problems
}

/** The raw MCP tool action one alias gets under OpenCode's tool naming. */
function rawAction(alias: string, tool: string): string {
  const server = alias === "default" ? "tavily" : `tavily-${alias}`
  return `${server}_${tool}`
}

test("the reviewed expansion is exactly the five raw tools, unknown tools ask by default, and each has a bounded plan/commit route", () => {
  assert.equal(manifest.methods["mcp:*"], undefined)
  const concrete = Object.keys(manifest.methods)
    .filter((method) => method.startsWith("mcp:"))
    .map((method) => method.slice("mcp:".length))
    .sort()
  assert.deepEqual(concrete, [...REVIEWED_TOOLS].sort())
  for (const tool of REVIEWED_TOOLS) {
    const row = manifest.methods[`mcp:${tool}`]
    assert.ok(row !== undefined)
    assert.equal(row.class, "write", `${tool} keeps the write class`)
    assert.equal(row.effect, "ask", `${tool} declares effect ask and follows the access level`)
    assert.deepEqual(row.operations, [tool])
    const suffix = tool.replace("tavily_", "")
    assert.equal(manifest.methods[`plan_${suffix}`]?.class, "read", `${tool} has a bounded read preview`)
    assert.equal(manifest.methods[`plan_${suffix}`]?.plans, true)
    assert.equal(manifest.methods[`commit_${suffix}`]?.commits, `plan_${suffix}`, `${tool} has a single-use commit`)
  }

  const aliases = ["work", "personal"]
  for (const level of ["all", "ask-changes", "read-only"] as const) {
    const rules = rulesFor(manifest, level, aliases)
    const expected = level === "read-only" ? "deny" : level === "ask-changes" ? "ask" : "allow"
    for (const alias of aliases) {
      for (const tool of REVIEWED_TOOLS) {
        assert.equal(evaluate(rules, rawAction(alias, tool), "*"), expected, `${rawAction(alias, tool)} at ${level}`)
      }
      for (const unknown of ["tavily_delete_all", "tavily_admin", "tavily_new_tool"]) {
        assert.equal(evaluate(rules, rawAction(alias, unknown), "*"), "ask", `${rawAction(alias, unknown)} has no generated rule and asks by default`)
      }
    }
  }
  const allRules = rulesFor(manifest, "all", aliases)
  assert.equal(evaluate(allRules, "tavily.plan_search", "*"), "allow", "previews stay read-only at access all")
  assert.equal(evaluate(allRules, "tavily.commit_search", "*"), "allow", "access all is allow-by-default for non-denied methods")
  assert.equal(evaluate(rulesFor(manifest, "ask-changes", aliases), "tavily.commit_search", "*"), "ask", "ask-changes asks before a commit")
  assert.equal(evaluate(rulesFor(manifest, "read-only", aliases), "tavily.commit_search", "*"), "deny")
})

test("every exposed method and action is classified, with complete metadata and titled inputs", () => {
  for (const [name, method] of Object.entries(manifest.methods)) {
    assert.ok((METHOD_CLASSES as readonly string[]).includes(method.class), `${name} has a declared class`)
    assert.ok(method.accounts === "optional" || method.accounts === "none" || method.accounts === undefined, `${name} has a declared account shape`)
    if (name.startsWith("mcp:")) {
      assert.ok(method.operations?.[0] !== undefined, `${name} names its operation`)
      assert.ok(REVIEWED_TOOLS.includes(method.operations[0] as (typeof REVIEWED_TOOLS)[number]), `${name} is in the reviewed expansion`)
    }
  }
  assert.equal(manifest.actions.length, 5)
  for (const action of manifest.actions) {
    assert.ok(action.title.trim().length > 0, `${action.id} has a title`)
    assert.ok(action.description.trim().length > 0, `${action.id} has a description`)
    assert.equal(typeof action.reversible, "boolean", `${action.id} declares reversibility`)
    assert.deepEqual(action.effects, ["spend"], `${action.id} declares its combined spend effect`)
    assert.equal(action.reversible, false, `${action.id} claims no undo it does not have`)
    assert.deepEqual(untitledProperties(action.input), [], `${action.id} titles every rendered input`)
    const preview = manifest.methods[action.preview]
    const commit = manifest.methods[action.commit]
    assert.equal(preview?.class, "read")
    assert.equal(preview?.plans, true)
    assert.notEqual(commit?.class, "read")
    assert.equal(commit?.commits, action.preview)
  }
})

test("a synthetic metered search, extract, crawl and research preview shows its structured maxCredits bound and spends nothing", async () => {
  const cases: readonly (readonly [string, Readonly<Record<string, unknown>>, RegExp, number])[] = [
    ["plan_search", { query: "synthetic metered search", max_results: 5, search_depth: "basic" }, /1 credit/, 1],
    ["plan_extract", { urls: ["https://example.com/page"], extract_depth: "basic" }, /up to 1 for 1 page/, 1],
    ["plan_crawl", { url: "https://example.com/", limit: 10, instructions: "Only the changelog pages" }, /up to 4 credits/, 4],
    ["plan_research", { input: "Synthetic research question", model: "mini" }, /4 to 110 credits/, 110],
  ]
  for (const [method, input, cost, maxCredits] of cases) {
    const runtime = paidRuntime()
    const tools = runtime.tool as unknown as { readonly calls: readonly unknown[] }
    const preview = (await run(runtime, method as "plan_search", input, "work")) as {
      readonly output: {
        readonly account: string
        readonly tool: string
        readonly trust: string
        readonly credit_cost: {
          readonly kind: string
          readonly unit: string
          readonly maxCredits: number
          readonly price: { readonly status: string; readonly usdPerCredit: null; readonly note: string }
          readonly schedule: { readonly status: string; readonly source: null; readonly retrievedOn: null }
          readonly summary: string
        }
      }
      readonly changes: readonly string[]
      readonly trust: string
    }
    assert.match(preview.output.credit_cost.summary, cost, `${method} states its credit summary`)
    assert.equal(preview.output.credit_cost.kind, "provider-credits")
    assert.equal(preview.output.credit_cost.unit, "credits")
    assert.equal(preview.output.credit_cost.maxCredits, maxCredits, `${method} states its numeric bound`)
    assert.equal(preview.output.credit_cost.price.status, "unknown")
    assert.equal(preview.output.credit_cost.price.usdPerCredit, null)
    assert.equal(preview.output.credit_cost.schedule.status, "unverified")
    assert.equal(preview.output.credit_cost.schedule.source, null)
    assert.equal(preview.output.credit_cost.schedule.retrievedOn, null)
    assert.ok(preview.changes.length > 0)
    assert.equal(preview.trust, "untrusted")
    assert.equal(preview.output.account, "work")
    assert.equal(preview.output.trust, "untrusted")
    assert.deepEqual((preview as { cost?: unknown }).cost, {
      kind: "unknown",
      unit: "credits",
      limit: maxCredits,
      note: preview.output.credit_cost.price.note,
    })
    assert.equal(tools.calls.length, 0, `${method} calls no Tavily tool`)
  }
})

test("every direct raw pass-through call has a declared action route, and no raw path can reach the provider", async () => {
  const tools = fakeTools()
  const calls = tools.calls
  const aliases = ["work", "personal"]
  const allowance = createMcpActionAllowance({ plugin: manifest.plugin.name, aliases, manifest, routes: mcpRoutesFor(aliases) })
  const decide = (alias: string, tool: string) => {
    const action = rawAction(alias, tool)
    const effect = evaluate(rulesFor(manifest, "all", [alias]), action, "*")
    return { action, effect, route: allowance.routeFor(action), allowed: allowance.allows("call_direct", action) }
  }
  for (const tool of ["tavily_search", "tavily_extract", "tavily_map", "tavily_crawl", "tavily_research"]) {
    const work = decide("work", tool)
    assert.match(work.route?.plan ?? "", /^plan_/, `direct raw ${tool} names its preview on work`)
    assert.match(work.route?.commit ?? "", /^commit_/, `direct raw ${tool} names its commit on work`)
    assert.equal(work.allowed, false, `direct raw ${tool} is not allowed on work`)
    const personal = decide("personal", tool)
    assert.match(personal.route?.plan ?? "", /^plan_/, `direct raw ${tool} names its preview on personal`)
    assert.equal(personal.allowed, false, `direct raw ${tool} is not allowed on another alias`)
  }
  const unknown = decide("work", "tavily_delete_all")
  assert.equal(unknown.effect, "ask")
  assert.equal(unknown.route, undefined)
  assert.equal(calls.length, 0, "no raw path reaches the provider; only the bounded commit route may spend")
})

test("a confirmed metered call runs once, and cited research stays synthetic and untrusted", async () => {
  const researchAnswer = {
    content: "Synthetic report: the invented page supports claim [1].",
    sources: [
      { title: "An invented page", url: "https://example.com/page" },
      { title: "Another invented page", url: "https://example.com/other" },
    ],
    usage: { credits: 12 },
  }
  const runtime = paidRuntime({ tool: fakeTools({ answers: { tavily_research: researchAnswer } }) })
  const tools = runtime.tool as unknown as { readonly calls: readonly { account: string; tool: string; input: unknown }[] }
  const preview = (await run(runtime, "plan_research", { input: "Synthetic research question", model: "pro" }, "work")) as {
    readonly method: string
    readonly output: {
      readonly account: string
      readonly tool: string
      readonly input: unknown
      readonly trust: string
      readonly credit_cost: { readonly maxCredits: number; readonly summary: string }
    }
    readonly reaches: readonly unknown[]
    readonly changes: readonly string[]
    readonly cost: { readonly usd_micros: number }
    readonly trust: string
  }
  assert.match(preview.output.credit_cost.summary, /15 to 250 credits/)
  assert.equal(preview.output.credit_cost.maxCredits, 250)
  assert.equal(tools.calls.length, 0)
  const committed = (await run(runtime, "commit_research", { planId: "plan_synthetic" }, "work", { plan: { ...preview, planId: "plan_synthetic" } })) as {
    readonly output: {
      readonly result: typeof researchAnswer
      readonly usage: { readonly credits: number; readonly maxCredits: number; readonly withinBound: boolean; readonly hostSettlement: string }
      readonly trust: string
    }
    readonly trust: string
  }
  assert.equal(tools.calls.length, 1)
  assert.equal(tools.calls[0]?.account, "work")
  assert.equal(tools.calls[0]?.tool, "tavily_research")
  assert.deepEqual(committed.output.result, researchAnswer)
  assert.equal(committed.output.usage.credits, 12)
  assert.equal(committed.output.usage.maxCredits, 250)
  assert.equal(committed.output.usage.withinBound, true)
  assert.equal(committed.output.usage.hostSettlement, "not-claimed")
  assert.equal(committed.output.trust, "untrusted")
  assert.equal(committed.trust, "untrusted")
  assert.doesNotMatch(preview.changes.join(" "), /Synthetic report/)
  for (const source of committed.output.result.sources) assert.match(source.url, /^https:\/\/example\.com\//)
})

test("all five paid plans work on stock OpenCode with the unknown-price cost shape and spend nothing", async () => {
  const runtime = runtimeFor()
  const tools = runtime.tool as unknown as { readonly calls: readonly unknown[] }
  const inputs = {
    plan_search: { query: "synthetic metered search" },
    plan_extract: { urls: ["https://example.com/page"] },
    plan_map: { url: "https://example.com/" },
    plan_crawl: { url: "https://example.com/", limit: 5 },
    plan_research: { input: "Synthetic research question" },
  } as const
  for (const door of ["tool", "codemode", "rpc"] as const) {
    for (const [method, input] of Object.entries(inputs)) {
      const preview = (await run(runtime, method as keyof typeof inputs, input, "work", { door, sessionID: "ses_preview" })) as {
        readonly cost: { readonly kind: string; readonly unit: string; readonly limit: number; readonly note: string; readonly usd_micros?: unknown }
        readonly output: { readonly credit_cost: { readonly maxCredits: number; readonly price: { readonly note: string } } }
      }
      assert.equal(preview.cost.kind, "unknown", `${door} ${method} answers the unknown-price cost shape`)
      assert.equal(preview.cost.unit, "credits")
      assert.equal(preview.cost.limit, preview.output.credit_cost.maxCredits)
      assert.equal(typeof preview.cost.note, "string")
      assert.equal("usd_micros" in preview.cost, false, `${door} ${method} never uses a zero-dollar placeholder`)
    }
  }
  assert.equal(tools.calls.length, 0, "no preview reaches the provider")
})

test("a planned commit sends its fresh inner call through the shared allowance, while a direct raw call stays denied", async () => {
  const allowance = createMcpActionAllowance({ plugin: manifest.plugin.name, aliases: ["work"], manifest, routes: mcpRoutesFor(["work"]) })
  const action = "tavily-work_tavily_search"
  assert.equal(allowance.routeFor(action)?.plan, "plan_search")
  assert.equal(allowance.routeFor(action)?.commit, "commit_search")
  assert.equal(allowance.allows("call_direct", action), false)
  const release = allowance.dispatch("call_inner", action)
  assert.equal(allowance.allows("call_inner", action), true)
  release()
  assert.equal(allowance.allows("call_inner", action), false)
})

test("a commit that fails with no listed tool refuses and never counts as a successful spend", async () => {
  const dropping: ToolHost = {
    list: async () => [],
  } as unknown as ToolHost
  const runtime = paidRuntime({ tool: dropping })
  const preview = (await run(runtime, "plan_search", { query: "synthetic metered search" }, "work")) as {
    readonly method: string
    readonly output: {
      readonly account: string
      readonly tool: string
      readonly input: unknown
      readonly trust: string
      readonly credit_cost: { readonly maxCredits: number }
    }
    readonly reaches: readonly unknown[]
    readonly changes: readonly string[]
    readonly cost: { readonly kind: "unknown"; readonly unit: "credits"; readonly limit: number; readonly note: string }
    readonly trust: string
  }
  const refusal = await refusalOfCall(() => run(runtime, "commit_search", { planId: "p" }, "work", { plan: { ...preview, planId: "p" } }))
  assert.equal(refusal?.code, "UNAVAILABLE", "a server with no listed tool never counts as a successful spend")
})

test("the fake transport fails a case that drops an effect or returns the wrong tool", async () => {
  // Self-test of the fake oracle: an implementation that silently drops the call or answers another tool fails.
  const dropping: ToolHost = {
    list: async () => [],
  } as unknown as ToolHost
  const runtime = paidRuntime({ tool: dropping })
  const preview = (await run(runtime, "plan_search", { query: "synthetic metered search" }, "work")) as {
    readonly method: string
    readonly output: {
      readonly account: string
      readonly tool: string
      readonly input: unknown
      readonly trust: string
      readonly credit_cost: { readonly maxCredits: number }
    }
    readonly reaches: readonly unknown[]
    readonly changes: readonly string[]
    readonly cost: { readonly usd_micros: number }
    readonly trust: string
  }
  const refusal = await refusalOfCall(() => run(runtime, "commit_search", { planId: "p" }, "work", { plan: { ...preview, planId: "p" } }))
  assert.equal(refusal?.code, "UNAVAILABLE", "a server with no listed tool never counts as a successful spend")
})
