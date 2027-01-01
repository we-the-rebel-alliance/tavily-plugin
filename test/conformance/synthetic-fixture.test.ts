/**
 * The programmatic Tavily synthetic fixture and adapter.
 *
 * These tests validate the fixture through the public conformance surface, drive the actual adapter over the mutable
 * synthetic ledger for every commit and raw MCP case, compare exact effects and complete state transitions against
 * independently declared expectations, and prove every undeclared argument, wrong alias, foreign server and wrong
 * payload is rejected with an attempt counted separately from application. Negative controls prove the checks fail
 * when a result, account, target, state, rejection or attempt count is wrong. The plugin has no cursor-bearing source,
 * so cursor conformance does not apply here; the pinned v0.8.3 generic worker cannot run the MCP routes either, which
 * the host tests cover separately.
 */
import assert from "node:assert/strict"
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  isTrustedSyntheticFixture,
  syntheticProviderFixture,
  type SyntheticEffectInput,
  type SyntheticExpectedEffect,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"
import { serverName } from "../../src/provider/client.ts"
import {
  callTavilyMcp,
  createFixture,
  createTavilyFixtureProvider,
  createTavilyFixtureState,
  simulatedCreditsOf,
  TAVILY_RAW_ARGUMENTS,
  tavilyAnswerAsk,
  type TavilyFixtureOptions,
  type TavilyMcpStatus,
} from "./synthetic-fixture.ts"

const freezeStruct = <T>(value: T): T => {
  if (typeof value !== "object" || value === null) return value
  for (const child of Object.values(value as Record<string, unknown>)) freezeStruct(child)
  return Object.freeze(value) as T
}

const TOOL_OF_ACTION: Readonly<Record<string, string>> = {
  "tavily.search": "tavily_search",
  "tavily.extract": "tavily_extract",
  "tavily.map": "tavily_map",
  "tavily.crawl": "tavily_crawl",
  "tavily.research": "tavily_research",
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

const sameJson = (left: unknown, right: unknown): boolean => canonical(left) === canonical(right)

interface AttemptOptions {
  readonly state?: Record<string, unknown>
  readonly account?: "work" | "personal"
  readonly server?: string
  readonly callAccount?: string | undefined
  readonly contextAccount?: string | undefined
}

interface BoundaryAttempt {
  readonly server: string
  readonly account: string | undefined
  readonly tool: string
  readonly arguments: unknown
  readonly contextAccount: string | undefined
  ok: boolean
  error?: string | undefined
}

interface AttemptResult {
  readonly ok: boolean
  readonly error?: string | undefined
  readonly output?: unknown
  readonly state: Record<string, unknown>
  readonly effects: readonly SyntheticEffectInput[]
  readonly attempts: number
  readonly trace: readonly BoundaryAttempt[]
}

async function attempt(tool: string, args: unknown, options: AttemptOptions = {}): Promise<AttemptResult> {
  const state = options.state ?? createTavilyFixtureState()
  const effects: SyntheticEffectInput[] = []
  const account = options.account ?? "work"
  const server = Object.hasOwn(options, "server") ? (options.server as string) : serverName(manifest.plugin.name, account)
  const callAccount = Object.hasOwn(options, "callAccount") ? options.callAccount : account
  const contextAccount = Object.hasOwn(options, "contextAccount") ? options.contextAccount : account
  const context: SyntheticProviderContext = {
    state,
    ...(contextAccount === undefined ? {} : { account: contextAccount }),
    credentials: { work: "synthetic-tavily-work", personal: "synthetic-tavily-personal" },
    recordEffect(effect) {
      effects.push(structuredClone(effect) as SyntheticEffectInput)
    },
  }
  const call = {
    server,
    ...(callAccount === undefined ? {} : { account: callAccount }),
    tool,
    arguments: args as Readonly<Record<string, unknown>>,
  }
  const trace: BoundaryAttempt[] = [
    {
      server,
      account: callAccount,
      tool,
      arguments: structuredClone(args),
      contextAccount,
      ok: false,
    },
  ]
  const record = trace[0]!
  try {
    const output = await callTavilyMcp(call, context)
    record.ok = true
    return { ok: true, output, state, effects, attempts: trace.length, trace }
  } catch (error) {
    record.error = error instanceof Error ? error.message : String(error)
    return { ok: false, error: record.error, state, effects, attempts: trace.length, trace }
  }
}

function withoutPath(value: unknown, path: readonly string[]): unknown {
  if (path.length === 0) return null
  if (!isRecord(value)) return value
  const [head, ...rest] = path
  if (head === undefined || !Object.hasOwn(value, head)) return value
  const copy = { ...value }
  if (rest.length === 0) delete copy[head]
  else copy[head] = withoutPath(value[head], rest)
  return copy
}

function atPath(value: unknown, path: readonly string[]): { present: boolean; value: unknown } {
  let current = value
  for (const key of path) {
    if (Array.isArray(current)) {
      const index = Number(key)
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return { present: false, value: undefined }
      current = current[index]
    } else if (isRecord(current) && Object.hasOwn(current, key)) {
      current = current[key]
    } else {
      return { present: false, value: undefined }
    }
  }
  return { present: true, value: current }
}

function effectProblems(
  effects: readonly SyntheticEffectInput[],
  before: unknown,
  after: unknown,
  expected: SyntheticExpectedEffect | undefined,
): string[] {
  if (expected === undefined) return ["no expected effect was declared"]
  if (effects.length !== 1) return [`recorded ${effects.length} provider effects, not exactly one`]
  const actual = effects[0]!
  const problems: string[] = []
  if (actual.operation !== expected.operation) problems.push(`operation ${actual.operation} != ${expected.operation}`)
  if (actual.account !== expected.account) problems.push(`account ${String(actual.account)} != ${expected.account}`)
  if (actual.target !== expected.target) problems.push(`target ${actual.target} != ${expected.target}`)
  if (sameJson(before, after)) problems.push("state was unchanged")
  const transition = expected.state
  if (!sameJson(withoutPath(before, transition.path), withoutPath(after, transition.path))) {
    problems.push(`state changed outside ${JSON.stringify(transition.path)}`)
  }
  const expectedState = structuredClone(before)
  const parent = atPath(expectedState, transition.path.slice(0, -1))
  const key = transition.path.at(-1)
  if (!parent.present || !isRecord(parent.value) || key === undefined) {
    problems.push(`state path ${JSON.stringify(transition.path)} is missing`)
  } else {
    const ledger = Array.isArray(parent.value[key]) ? [...(parent.value[key] as unknown[])] : undefined
    if (ledger === undefined) {
      problems.push(`state path ${JSON.stringify(transition.path)} is not a collection`)
    } else {
      if (transition.identity !== undefined) {
        const identity = transition.identity
        const matches = ledger.filter((entry) => isRecord(entry) && Object.entries(identity).every(([field, value]) => sameJson(entry[field], value)))
        if (matches.length !== 0) problems.push("before entity was present")
        ledger.push(structuredClone(transition.after))
        parent.value[key] = ledger
      } else {
        parent.value[key] = structuredClone(transition.after)
      }
      const actualAt = atPath(after, transition.path)
      if (!actualAt.present) problems.push(`after state path ${JSON.stringify(transition.path)} is missing`)
    }
  }
  if (problems.length === 0 && !sameJson(expectedState, after)) problems.push("state differs from the declared target-bearing transition")
  return problems
}

function resultProblems(actual: unknown, expected: unknown): string[] {
  return sameJson(actual, expected) ? [] : ["result differs from the expected synthetic result"]
}

function expectedAnswer(tool: string, args: Readonly<Record<string, unknown>>, credits: number): unknown {
  const usage = { credits }
  const prefix = (url: string): string => (url.endsWith("/") ? url : `${url}/`)
  switch (tool) {
    case "tavily_search":
      return {
        results: [
          {
            title: "Fixture synthetic result",
            url: "https://example.test/fixture/result-1",
            content: `Synthetic excerpt for ${String(args["query"])}.`,
            score: 0.9,
          },
        ],
        response_time: 0.25,
        usage,
      }
    case "tavily_extract": {
      const urls = args["urls"] as readonly string[]
      return { results: urls.map((url) => ({ url, raw_content: `Synthetic page text for ${url}.` })), failed_results: [], usage }
    }
    case "tavily_map": {
      const url = String(args["url"])
      const limit = typeof args["limit"] === "number" ? args["limit"] : 50
      return {
        base_url: url,
        results: Array.from({ length: Math.min(limit, 2) }, (_, index) => `${prefix(url)}link-${index + 1}`),
        response_time: 0.2,
        usage,
      }
    }
    case "tavily_crawl": {
      const url = String(args["url"])
      const limit = typeof args["limit"] === "number" ? args["limit"] : 50
      return {
        base_url: url,
        results: Array.from({ length: Math.min(limit, 2) }, (_, index) => ({
          url: `${prefix(url)}page-${index + 1}`,
          raw_content: `Synthetic crawl text for ${prefix(url)}page-${index + 1}.`,
        })),
        response_time: 0.5,
        usage,
      }
    }
    default:
      return {
        content: `Synthetic research report for ${String(args["input"])}.`,
        sources: [
          { title: "Fixture synthetic source 1", url: "https://example.test/fixture/source-1" },
          { title: "Fixture synthetic source 2", url: "https://example.test/fixture/source-2" },
        ],
        usage,
      }
  }
}

const fixture = createFixture()

test("the fixture is trusted, complete for all five commit and raw MCP cases, and independently specified", () => {
  assert.equal(isTrustedSyntheticFixture(fixture), true)
  assert.equal(fixture.plugin, "tavily")
  assert.deepEqual(
    fixture.accounts.map((account) => account.alias),
    ["work", "personal"],
  )
  for (const account of fixture.accounts) {
    assert.match(account.credential ?? "", /^synthetic-/)
    assert.deepEqual(account.profile, {})
  }
  assert.deepEqual(fixture.state, createTavilyFixtureState())
  const commitMethods = manifest.actions.map((action) => action.commit).sort()
  const rawMethods = Object.keys(manifest.methods)
    .filter((method) => method.startsWith("mcp:"))
    .sort()
  assert.equal(commitMethods.length, 5)
  assert.equal(rawMethods.length, 5)
  assert.deepEqual(Object.keys(fixture.expectedEffects).sort(), [...commitMethods, ...rawMethods].sort())
  assert.deepEqual(Object.keys(fixture.inputs).sort(), [...manifest.actions.map((action) => action.preview), "probe"].sort())
  assert.deepEqual(fixture.inputs["probe"], {})
  for (const action of manifest.actions) {
    const input = fixture.inputs[action.preview]
    assert.ok(input !== undefined, `${action.id} has a positive plan input`)
    const effect = fixture.expectedEffects[action.commit]
    assert.ok(effect !== undefined, `${action.commit} has an expected effect`)
    assert.equal(effect.account, "work")
    assert.equal(effect.operation, TOOL_OF_ACTION[action.id])
    assert.notEqual(effect.target, "")
    const after = effect.state.after as Record<string, unknown>
    assert.equal(after["target"], effect.target)
    assert.equal(after["operation"], effect.operation)
    assert.equal(after["account"], "work")
    const expectedCommitCredits: Readonly<Record<string, number>> = {
      commit_search: 1,
      commit_extract: 1,
      commit_map: 2,
      commit_crawl: 3,
      commit_research: 12,
    }
    assert.equal(after["credits"], expectedCommitCredits[action.commit])
    assert.equal(after["credits"], simulatedCreditsOf(TOOL_OF_ACTION[action.id] as keyof typeof TAVILY_RAW_ARGUMENTS, after["input"] as Readonly<Record<string, unknown>>))
  }
  const expectedRawCharges: Readonly<Record<string, { readonly target: string; readonly credits: number }>> = {
    tavily_search: { target: "Fixture raw search query", credits: 1 },
    tavily_extract: { target: "https://example.test/fixture/raw-page", credits: 1 },
    tavily_map: { target: "https://example.test/fixture/raw/", credits: 1 },
    tavily_crawl: { target: "https://example.test/fixture/raw/", credits: 3 },
    tavily_research: { target: "Fixture raw research task", credits: 12 },
  }
  for (const tool of Object.keys(TAVILY_RAW_ARGUMENTS) as (keyof typeof TAVILY_RAW_ARGUMENTS)[]) {
    const effect = fixture.expectedEffects[`mcp:${tool}`]
    assert.ok(effect !== undefined)
    assert.equal(effect.account, "work")
    assert.equal(effect.operation, tool)
    assert.equal(effect.target, expectedRawCharges[tool]?.target)
    assert.equal((effect.state.after as Record<string, unknown>)["target"], expectedRawCharges[tool]?.target)
    assert.equal((effect.state.after as Record<string, unknown>)["credits"], expectedRawCharges[tool]?.credits)
    assert.equal(simulatedCreditsOf(tool, TAVILY_RAW_ARGUMENTS[tool]), expectedRawCharges[tool]?.credits)
  }
  assert.equal(simulatedCreditsOf("tavily_search", { query: "basic", search_depth: "basic" }), 1)
  assert.equal(simulatedCreditsOf("tavily_search", { query: "advanced", search_depth: "advanced" }), 2)
  assert.equal(simulatedCreditsOf("tavily_extract", { urls: ["https://example.test/a"] }), 1)
  assert.equal(simulatedCreditsOf("tavily_map", { url: "https://example.test/", limit: 20 }), 2)
  assert.equal(simulatedCreditsOf("tavily_crawl", { url: "https://example.test/", limit: 10, instructions: "Only pages" }), 3)
  assert.equal(simulatedCreditsOf("tavily_research", { input: "task", model: "mini" }), 12)
})

test("createFixture accepts a genuine separate contract graph factory and observes the actual trusted result callbacks", async () => {
  const graph = await loadIsolatedContractGraph()
  try {
    const probe = graph.syntheticProviderFixture({ plugin: "tavily", accounts: [{ alias: "work" }] })
    assert.equal(graph.isTrustedSyntheticFixture(probe), true)
    assert.equal(isTrustedSyntheticFixture(probe), false, "the isolated graph has its own trust WeakMap")

    const created = createFixture(graph.syntheticProviderFixture)
    assert.equal(graph.isTrustedSyntheticFixture(created), true, "the matching foreign graph trusts its own result")
    assert.equal(isTrustedSyntheticFixture(created), false, "the local graph does not fabricate trust for a foreign result")
    const separate = createFixture()
    assert.deepEqual(capturePublic(created), freezeStruct(capturePublic(separate)))

    const observed = graph.syntheticFixtureSpec(created)
    assert.ok(observed !== undefined, "the matching graph's private fixture spec is observable")
    assert.equal(observed.plugin, "tavily")
    assert.deepEqual(observed.accounts, separate.accounts)
    assert.deepEqual(observed.state, separate.state)
    assert.deepEqual(observed.inputs, separate.inputs)
    assert.deepEqual(observed.expectedEffects, separate.expectedEffects)
    assert.equal(observed.answerAsk, tavilyAnswerAsk)
    assert.equal(observed.mcp?.call, callTavilyMcp)
    const observedTools = observed.mcp?.tools ?? []
    assert.deepEqual(
      observedTools.map((tool) => tool.name).sort(),
      Object.keys(TAVILY_RAW_ARGUMENTS).sort(),
    )
    for (const tool of observedTools) {
      assert.equal(tool.mutating, true)
      assert.deepEqual(tool.arguments, TAVILY_RAW_ARGUMENTS[tool.name as keyof typeof TAVILY_RAW_ARGUMENTS])
    }
    assert.equal(observed.answerAsk!({ action: "tavily.commit_search", resources: ["*"], probe: "refusal" }), "deny")
    for (const probeKind of ["normal", "approval", "repeat", "uncertain"] as const) {
      assert.equal(observed.answerAsk!({ action: "tavily.commit_search", resources: ["*"], probe: probeKind }), "approve")
    }
    const callbackState = structuredClone(created.state)
    const effects: SyntheticEffectInput[] = []
    const answer = await observed.mcp!.call!(
      { server: "tavily-work", account: "work", tool: "tavily_search", arguments: TAVILY_RAW_ARGUMENTS["tavily_search"] },
      {
        state: callbackState,
        account: "work",
        credentials: { work: "synthetic-tavily-work", personal: "synthetic-tavily-personal" },
        recordEffect: (effect) => void effects.push(effect),
      },
    )
    assert.deepEqual(answer, expectedAnswer("tavily_search", TAVILY_RAW_ARGUMENTS["tavily_search"], 1))
    assert.deepEqual(effects, [
      { operation: "tavily_search", account: "work", target: "Fixture raw search query", detail: { tool: "tavily_search", credits: 1 } },
    ])
    assert.deepEqual(callbackState, {
      accounts: {
        work: { ledger: [created.expectedEffects["mcp:tavily_search"]!.state.after] },
        personal: { ledger: [] },
      },
    })

    const wrongControls: readonly (readonly [string, (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture, RegExp])[] = [
      ["unconditional approval callback", (spec) => graph.syntheticProviderFixture({ ...spec, answerAsk: () => "approve" }), /private answerAsk callback/],
      ["empty MCP tools", (spec) => graph.syntheticProviderFixture({ ...spec, mcp: { ...spec.mcp, tools: [] } }), /private mcp tools/],
      ["missing MCP callback", (spec) => graph.syntheticProviderFixture({ ...spec, mcp: { tools: spec.mcp?.tools ?? [] } }), /private mcp call callback/],
      [
        "null MCP callback",
        (spec) => graph.syntheticProviderFixture({ ...spec, mcp: { tools: spec.mcp?.tools ?? [], call: null as never } }),
        /SYNTHETIC_FIXTURE_INVALID/,
      ],
    ]
    for (const [label, wrong, pattern] of wrongControls) {
      assert.throws(() => createFixture(wrong as never), pattern, label)
    }
  } finally {
    graph.cleanup()
  }
})

test("the fixture accepts an injected public factory and keeps newer-kit options and status opt-in", async () => {
  const separate = createFixture()
  const freeze = <T>(value: T): T => {
    if (typeof value !== "object" || value === null) return value
    for (const child of Object.values(value as Record<string, unknown>)) freeze(child)
    return Object.freeze(value) as T
  }
  const preFactoryExpectation = freeze(capturePublic(separate))
  let captured: (SyntheticProviderFixtureSpec & TavilyFixtureOptions) | undefined
  const custom = createFixture((spec) => {
    captured = spec as SyntheticProviderFixtureSpec & TavilyFixtureOptions
    return syntheticProviderFixture(spec)
  })
  assert.equal(isTrustedSyntheticFixture(custom), true)
  assert.ok(captured !== undefined)
  assert.deepEqual(capturePublic(custom), preFactoryExpectation)
  assert.deepEqual(capturePublic(captured as never), preFactoryExpectation)
  assert.equal(Object.hasOwn(captured, "options"), false)
  assert.equal(Object.hasOwn(captured, "mcpStatus"), false)
  assert.equal(Object.hasOwn(captured, "uncertain"), false)
  assert.equal(captured.plugin, "tavily")
  const capturedInputs = captured.inputs
  const capturedEffects = captured.expectedEffects
  assert.ok(capturedInputs !== undefined)
  assert.ok(capturedEffects !== undefined)
  assert.equal(Object.isFrozen(captured), true)
  assert.equal(Object.isFrozen(captured.state), true)
  assert.equal(Object.isFrozen(capturedInputs), true)
  assert.equal(Object.isFrozen(capturedInputs["plan_search"]), true)
  assert.equal(Object.isFrozen(capturedEffects), true)
  assert.equal(Object.isFrozen(capturedEffects["commit_search"]), true)
  assert.equal(Object.isFrozen(captured.mcp?.tools), true)
  assert.throws(() => {
    ;(capturedInputs["plan_search"] as Record<string, unknown>)["query"] = "changed"
  }, TypeError)
  const tools = captured.mcp?.tools ?? []
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    Object.keys(TAVILY_RAW_ARGUMENTS).sort(),
  )
  for (const tool of tools) {
    assert.equal(tool.mutating, true)
    assert.deepEqual(tool.arguments, TAVILY_RAW_ARGUMENTS[tool.name as keyof typeof TAVILY_RAW_ARGUMENTS])
  }
  assert.equal(captured.mcp?.call, callTavilyMcp)
  assert.equal(captured.answerAsk, tavilyAnswerAsk)
  let capturedDefault: (SyntheticProviderFixtureSpec & TavilyFixtureOptions) | undefined
  const defaultInstance = createFixture((spec) => {
    capturedDefault = spec as SyntheticProviderFixtureSpec & TavilyFixtureOptions
    return syntheticProviderFixture(spec)
  })
  assert.deepEqual(capturePublic(defaultInstance), preFactoryExpectation)
  assert.equal(captured.mcp?.call, capturedDefault?.mcp?.call)
  assert.equal(captured.answerAsk, capturedDefault?.answerAsk)

  const callbackState = structuredClone(separate.state)
  const callbackEffects: SyntheticEffectInput[] = []
  const callbackAnswer = await captured.mcp!.call!(
    { server: "tavily-work", account: "work", tool: "tavily_search", arguments: TAVILY_RAW_ARGUMENTS["tavily_search"] },
    {
      state: callbackState,
      account: "work",
      credentials: { work: "synthetic-tavily-work", personal: "synthetic-tavily-personal" },
      recordEffect: (effect) => void callbackEffects.push(effect),
    },
  )
  assert.deepEqual(callbackAnswer, expectedAnswer("tavily_search", TAVILY_RAW_ARGUMENTS["tavily_search"], 1))
  assert.deepEqual(callbackEffects, [
    { operation: "tavily_search", account: "work", target: "Fixture raw search query", detail: { tool: "tavily_search", credits: 1 } },
  ])
  assert.deepEqual(
    (callbackState as { accounts: { work: { ledger: unknown[] } } }).accounts.work.ledger,
    [separate.expectedEffects["mcp:tavily_search"]!.state.after],
  )
  assert.equal(captured.answerAsk!({ action: "tavily.commit_search", resources: ["*"], probe: "refusal" }), "deny")

  const wrongFactories: readonly (readonly [string, (spec: SyntheticProviderFixtureSpec & TavilyFixtureOptions) => ReturnType<typeof syntheticProviderFixture>])[] = [
    ["wrong plugin", (spec) => syntheticProviderFixture({ ...spec, plugin: "other" })],
    [
      "changed query",
      (spec) => {
        const inputs = structuredClone(spec.inputs ?? {}) as Record<string, Record<string, unknown>>
        inputs["plan_search"] = { ...(inputs["plan_search"] ?? {}), query: "Changed query" }
        return syntheticProviderFixture({ ...spec, inputs })
      },
    ],
    [
      "changed commit charge",
      (spec) => {
        const expected = structuredClone(spec.expectedEffects ?? {}) as Record<string, SyntheticExpectedEffect>
        const after = expected["commit_search"]!.state.after as Record<string, unknown>
        after["credits"] = 99
        return syntheticProviderFixture({ ...spec, expectedEffects: expected })
      },
    ],
    [
      "changed raw charge",
      (spec) => {
        const expected = structuredClone(spec.expectedEffects ?? {}) as Record<string, SyntheticExpectedEffect>
        const after = expected["mcp:tavily_map"]!.state.after as Record<string, unknown>
        after["credits"] = 99
        return syntheticProviderFixture({ ...spec, expectedEffects: expected })
      },
    ],
    [
      "changed target",
      (spec) => {
        const expected = structuredClone(spec.expectedEffects ?? {}) as Record<string, SyntheticExpectedEffect>
        const after = expected["mcp:tavily_map"]!.state.after as Record<string, unknown>
        after["target"] = "https://example.test/other/"
        return syntheticProviderFixture({ ...spec, expectedEffects: expected })
      },
    ],
    [
      "mutates frozen spec",
      (spec) => {
        ;(spec.inputs!["plan_search"] as Record<string, unknown>)["query"] = "Changed query"
        return syntheticProviderFixture(spec)
      },
    ],
    ["untrusted return", (spec) => JSON.parse(JSON.stringify({ plugin: spec.plugin })) as never],
  ]
  for (const [label, wrong] of wrongFactories) {
    assert.throws(
      () => createFixture((spec) => wrong(spec as SyntheticProviderFixtureSpec & TavilyFixtureOptions)),
      /SYNTHETIC_FIXTURE_INVALID|does not match the immutable pre-factory Tavily expectation|untrusted|read only|Cannot assign|TypeError/i,
      label,
    )
  }

  const statuses: Readonly<Record<string, TavilyMcpStatus>> = {
    "tavily-work": { status: "needs_auth", error: "synthetic sign-in required" },
    "tavily-personal": { status: "failed", error: "synthetic connection failure" },
  }
  let withOptions: (SyntheticProviderFixtureSpec & TavilyFixtureOptions) | undefined
  const configured = createFixture(
    (spec) => {
      withOptions = spec as SyntheticProviderFixtureSpec & TavilyFixtureOptions
      return syntheticProviderFixture(spec)
    },
    { options: { websearch: false }, mcpStatus: statuses, uncertain: { method: "commit_search" } },
  )
  assert.equal(isTrustedSyntheticFixture(configured), true)
  assert.deepEqual(withOptions?.options, { websearch: false })
  assert.deepEqual(withOptions?.mcpStatus, statuses)
  assert.deepEqual(withOptions?.uncertain, { method: "commit_search" })
  assert.equal(Object.hasOwn(withOptions?.options ?? {}, "access"), false)
  assert.equal(Object.hasOwn(withOptions?.options ?? {}, "accounts"), false)
  const overloaded = createFixture({ options: { websearch: false } })
  assert.equal(isTrustedSyntheticFixture(overloaded), true)
})


test("drives all five commit and raw MCP cases with exact responses, effects, complete state and sibling isolation", async () => {
  for (const action of manifest.actions) {
    const tool = TOOL_OF_ACTION[action.id]!
    const expected = fixture.expectedEffects[action.commit]!
    const vendorInput = (expected.state.after as Record<string, unknown>)["input"] as Readonly<Record<string, unknown>>
    const credits = (expected.state.after as Record<string, unknown>)["credits"] as number
    const state = createTavilyFixtureState()
    const before = structuredClone(state)
    const result = await attempt(tool, vendorInput, { state })
    assert.equal(result.ok, true, result.error)
    assert.equal(result.attempts, 1)
    assert.deepEqual(resultProblems(result.output, expectedAnswer(tool, vendorInput, credits)), [])
    assert.deepEqual(effectProblems(result.effects, before, result.state, expected), [], action.commit)
    assert.deepEqual(atPath(result.state, ["accounts", "personal", "ledger"]).value, [])
    assert.deepEqual(result.effects, [{ operation: tool, account: "work", target: expected.target, detail: { tool, credits } }])
    assert.deepEqual(result.state, {
      accounts: { work: { ledger: [expected.state.after] }, personal: { ledger: [] } },
    })
  }
  for (const tool of Object.keys(TAVILY_RAW_ARGUMENTS) as (keyof typeof TAVILY_RAW_ARGUMENTS)[]) {
    const expected = fixture.expectedEffects[`mcp:${tool}`]!
    const args = TAVILY_RAW_ARGUMENTS[tool]
    const state = createTavilyFixtureState()
    const before = structuredClone(state)
    const credits = (expected.state.after as Record<string, unknown>)["credits"] as number
    const result = await attempt(tool, args, { state })
    assert.equal(result.ok, true, result.error)
    assert.equal(result.attempts, 1)
    assert.deepEqual(resultProblems(result.output, expectedAnswer(tool, args, credits)), [])
    assert.deepEqual(effectProblems(result.effects, before, result.state, expected), [], `mcp:${tool}`)
    assert.deepEqual(atPath(result.state, ["accounts", "personal", "ledger"]).value, [])
    assert.deepEqual(result.state, {
      accounts: { work: { ledger: [expected.state.after] }, personal: { ledger: [] } },
    })
  }
  for (const action of manifest.actions) {
    const tool = TOOL_OF_ACTION[action.id]!
    const expected = fixture.expectedEffects[action.commit]!
    const vendorInput = (expected.state.after as Record<string, unknown>)["input"] as Readonly<Record<string, unknown>>
    const personalExpected: SyntheticExpectedEffect = {
      operation: expected.operation,
      account: "personal",
      target: expected.target,
      state: {
        path: ["accounts", "personal", "ledger"],
        identity: { id: "charge_1" },
        after: { ...(expected.state.after as Record<string, unknown>), account: "personal" },
      },
    }
    const state = createTavilyFixtureState()
    const before = structuredClone(state)
    const result = await attempt(tool, vendorInput, { account: "personal", state })
    assert.equal(result.ok, true, result.error)
    assert.deepEqual(effectProblems(result.effects, before, result.state, personalExpected), [], `${action.id} personal`)
    assert.deepEqual(atPath(result.state, ["accounts", "work", "ledger"]).value, [])
  }
  const provider = createTavilyFixtureProvider()
  const args = TAVILY_RAW_ARGUMENTS["tavily_search"]
  const answer = await provider.call({ server: "tavily-work", account: "work", tool: "tavily_search", arguments: args })
  assert.deepEqual(answer, expectedAnswer("tavily_search", args, 1))
  assert.equal(provider.attempts.length, 1)
  assert.equal(provider.attempts[0]?.ok, true)
  assert.equal(provider.effects.length, 1)
  provider.reset()
  assert.equal(provider.attempts.length, 0)
  assert.equal(provider.effects.length, 0)
  assert.deepEqual(provider.state, createTavilyFixtureState())
})

const stateWithSentinel = (): Record<string, unknown> => {
  const state = createTavilyFixtureState()
  const accounts = state["accounts"] as { readonly personal: { readonly ledger: unknown[] } }
  accounts.personal.ledger.push({
    id: "personal_sentinel",
    account: "personal",
    operation: "personal.sentinel",
    target: "personal-sentinel",
    input: {},
    credits: 0,
  })
  return state
}

const assertRefusedUnchanged = (result: AttemptResult, snapshot: Record<string, unknown>, pattern?: RegExp): void => {
  assert.equal(result.ok, false)
  if (pattern !== undefined) assert.match(result.error ?? "", pattern)
  assert.equal(result.attempts, 1)
  assert.equal(result.trace.length, 1)
  assert.equal(result.trace[0]?.ok, false)
  assert.deepEqual(result.effects, [])
  assert.deepEqual(result.state, snapshot)
}

const capturePublic = (value: SyntheticProviderFixture) => ({
  plugin: value.plugin,
  accounts: structuredClone(value.accounts),
  state: structuredClone(value.state),
  inputs: structuredClone(value.inputs),
  expectedEffects: structuredClone(value.expectedEffects),
  ...(value.uncertain === undefined ? {} : { uncertain: structuredClone(value.uncertain) }),
})

interface IsolatedContractGraph {
  readonly syntheticProviderFixture: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
  readonly isTrustedSyntheticFixture: (value: unknown) => boolean
  readonly syntheticFixtureSpec: (value: unknown) => SyntheticProviderFixtureSpec | undefined
  readonly cleanup: () => void
}

/** Load an isolated copy of the pinned contract package with a test-only export of its private spec accessor. */
async function loadIsolatedContractGraph(): Promise<IsolatedContractGraph> {
  const source = fileURLToPath(new URL("../../node_modules/@we-the-rebel-alliance/plugin-contract", import.meta.url))
  const originalChunk = join(source, "dist", "chunks", "chunk-QVJLQOP7.js")
  const originalSource = readFileSync(originalChunk, "utf8")
  const root = mkdtempSync(join(tmpdir(), "tavily-contract-graph-"))
  try {
    cpSync(join(source, "dist"), join(root, "dist"), { recursive: true })
    cpSync(join(source, "package.json"), join(root, "package.json"))
    const chunkPath = join(root, "dist", "chunks", "chunk-QVJLQOP7.js")
    appendFileSync(chunkPath, "\nexport { syntheticFixtureSpec };\n")
    const conformance = (await import(pathToFileURL(join(root, "dist", "conformance.js")).href)) as {
      readonly syntheticProviderFixture: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
      readonly isTrustedSyntheticFixture: (value: unknown) => boolean
    }
    const chunk = (await import(pathToFileURL(chunkPath).href)) as {
      readonly syntheticFixtureSpec: (value: unknown) => SyntheticProviderFixtureSpec | undefined
    }
    if (typeof chunk.syntheticFixtureSpec !== "function") throw new Error("the isolated contract copy did not expose its private fixture spec")
    return {
      syntheticProviderFixture: conformance.syntheticProviderFixture,
      isTrustedSyntheticFixture: conformance.isTrustedSyntheticFixture,
      syntheticFixtureSpec: chunk.syntheticFixtureSpec,
      cleanup: () => rmSync(root, { recursive: true, force: true }),
    }
  } catch (error) {
    rmSync(root, { recursive: true, force: true })
    throw error
  } finally {
    assert.equal(readFileSync(originalChunk, "utf8"), originalSource, "the pinned contract package source stays untouched")
  }
}

test("records exact ordered boundary attempts before validation through refused-success-refused with null fields", async () => {
  const state = createTavilyFixtureState()
  const before = structuredClone(state)
  const invalidFirst = { ...TAVILY_RAW_ARGUMENTS["tavily_search"], max_results: null }
  const invalidThird = { ...TAVILY_RAW_ARGUMENTS["tavily_search"], include_usage: null }
  const first = await attempt("tavily_search", invalidFirst, { state })
  assert.equal(first.ok, false)
  assert.equal(first.attempts, 1)
  assert.deepEqual(first.trace, [
    { server: "tavily-work", account: "work", tool: "tavily_search", arguments: invalidFirst, contextAccount: "work", ok: false, error: first.error },
  ])
  assert.deepEqual(first.state, before)
  assert.deepEqual(first.effects, [])
  assert.equal(Object.hasOwn(invalidFirst, "max_results"), true)
  assert.equal(invalidFirst["max_results"], null)

  const valid = await attempt("tavily_search", TAVILY_RAW_ARGUMENTS["tavily_search"], { state })
  assert.equal(valid.ok, true, valid.error)
  assert.equal(valid.attempts, 1)
  assert.deepEqual(valid.trace, [
    { server: "tavily-work", account: "work", tool: "tavily_search", arguments: TAVILY_RAW_ARGUMENTS["tavily_search"], contextAccount: "work", ok: true },
  ])
  const afterSuccess = structuredClone(valid.state)
  assert.deepEqual(valid.effects, [
    { operation: "tavily_search", account: "work", target: "Fixture raw search query", detail: { tool: "tavily_search", credits: 1 } },
  ])
  assert.deepEqual(afterSuccess, {
    accounts: {
      work: { ledger: [fixture.expectedEffects["mcp:tavily_search"]!.state.after] },
      personal: { ledger: [] },
    },
  })

  const third = await attempt("tavily_search", invalidThird, { state })
  assert.equal(third.ok, false)
  assert.equal(third.attempts, 1)
  assert.deepEqual(third.trace, [
    { server: "tavily-work", account: "work", tool: "tavily_search", arguments: invalidThird, contextAccount: "work", ok: false, error: third.error },
  ])
  assert.deepEqual(third.state, afterSuccess)
  assert.deepEqual(third.effects, [])
  assert.equal(Object.hasOwn(invalidThird, "include_usage"), true)
  assert.equal(invalidThird["include_usage"], null)

  const provider = createTavilyFixtureProvider()
  await assert.rejects(
    () => provider.call({ server: "tavily-work", account: "work", tool: "tavily_search", arguments: invalidFirst }),
    /invalid tavily_search fixture request/i,
  )
  const answer = await provider.call({
    server: "tavily-work",
    account: "work",
    tool: "tavily_search",
    arguments: TAVILY_RAW_ARGUMENTS["tavily_search"],
  })
  assert.deepEqual(answer, expectedAnswer("tavily_search", TAVILY_RAW_ARGUMENTS["tavily_search"], 1))
  await assert.rejects(
    () => provider.call({ server: "tavily-work", account: "work", tool: "tavily_search", arguments: invalidThird }),
    /invalid tavily_search fixture request/i,
  )
  assert.deepEqual(
    provider.attempts.map((entry) => ({
      server: entry.server,
      account: entry.account,
      tool: entry.tool,
      arguments: entry.arguments,
      ok: entry.ok,
    })),
    [
      { server: "tavily-work", account: "work", tool: "tavily_search", arguments: invalidFirst, ok: false },
      { server: "tavily-work", account: "work", tool: "tavily_search", arguments: TAVILY_RAW_ARGUMENTS["tavily_search"], ok: true },
      { server: "tavily-work", account: "work", tool: "tavily_search", arguments: invalidThird, ok: false },
    ],
  )
  assert.deepEqual(provider.effects, [
    { operation: "tavily_search", account: "work", target: "Fixture raw search query", detail: { tool: "tavily_search", credits: 1 } },
  ])
  assert.deepEqual(provider.state, afterSuccess)
  const extraCall = {
    server: "tavily-work",
    account: "work",
    tool: "tavily_search",
    arguments: TAVILY_RAW_ARGUMENTS["tavily_search"],
    unexpected: null,
  }
  await assert.rejects(() => provider.call(extraCall as never), /unknown field unexpected/i)
  const extraAttempt = provider.attempts.at(-1) as unknown as Record<string, unknown>
  assert.equal(extraAttempt["unexpected"], null)
  assert.equal(extraAttempt["ok"], false)
  assert.equal(provider.effects.length, 1)
  assert.deepEqual(provider.state, afterSuccess)
})

test("preserves caller values without mutating them, and derives the target from the actual arguments", async () => {
  const args = { query: "  Fixture padded query  ", search_depth: "basic" }
  const original = structuredClone(args)
  const state = createTavilyFixtureState()
  const result = await attempt("tavily_search", args, { state })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(args, original)
  assert.deepEqual(resultProblems(result.output, expectedAnswer("tavily_search", args, 1)), [])
  const entry = atPath(result.state, ["accounts", "work", "ledger", "0"]).value as Record<string, unknown>
  assert.equal(entry["target"], "  Fixture padded query  ")
  assert.equal((entry["input"] as Record<string, unknown>)["query"], "  Fixture padded query  ")
  assert.notDeepEqual(effectProblems(result.effects, createTavilyFixtureState(), result.state, fixture.expectedEffects["commit_search"]), [])
})

test("rejects undeclared arguments, wrong aliases, foreign servers, malformed calls and wrong payloads before application", async () => {
  const cases: readonly { readonly tool: keyof typeof TAVILY_RAW_ARGUMENTS; readonly args: Readonly<Record<string, unknown>> }[] = [
    ...manifest.actions.map((action) => {
      const tool = TOOL_OF_ACTION[action.id]! as keyof typeof TAVILY_RAW_ARGUMENTS
      const after = fixture.expectedEffects[action.commit]!.state.after as Record<string, unknown>
      return { tool, args: after["input"] as Readonly<Record<string, unknown>> }
    }),
    ...(Object.keys(TAVILY_RAW_ARGUMENTS) as (keyof typeof TAVILY_RAW_ARGUMENTS)[]).map((tool) => ({ tool, args: TAVILY_RAW_ARGUMENTS[tool] })),
  ]
  for (const entry of cases) {
    const extraState = stateWithSentinel()
    const extraSnapshot = structuredClone(extraState)
    const extra = await attempt(entry.tool, { ...entry.args, __undeclared_argument: "sentinel" }, { state: extraState })
    assertRefusedUnchanged(extra, extraSnapshot, /not a declared argument|invalid .* fixture request/i)
    assert.deepEqual(extra.trace[0]?.arguments, { ...entry.args, __undeclared_argument: "sentinel" })

    const wrongServerState = stateWithSentinel()
    const wrongServerSnapshot = structuredClone(wrongServerState)
    const wrongServer = await attempt(entry.tool, entry.args, {
      state: wrongServerState,
      account: "work",
      server: "tavily-personal",
    })
    assertRefusedUnchanged(wrongServer, wrongServerSnapshot, /server tavily-personal does not match account work/i)
    assert.equal(wrongServer.trace[0]?.server, "tavily-personal")
    assert.deepEqual(wrongServer.trace[0]?.arguments, entry.args)

    const wrongPairState = stateWithSentinel()
    const wrongPairSnapshot = structuredClone(wrongPairState)
    const wrongPair = await attempt(entry.tool, entry.args, {
      state: wrongPairState,
      account: "work",
      callAccount: "personal",
      contextAccount: "work",
      server: "tavily-personal",
    })
    assertRefusedUnchanged(wrongPair, wrongPairSnapshot, /does not match active account/i)
    assert.equal(wrongPair.trace[0]?.account, "personal")
    assert.equal(wrongPair.trace[0]?.contextAccount, "work")
    assert.deepEqual(wrongPair.trace[0]?.arguments, entry.args)

    const unknownActiveState = stateWithSentinel()
    const unknownActiveSnapshot = structuredClone(unknownActiveState)
    const unknownActive = await attempt(entry.tool, entry.args, {
      state: unknownActiveState,
      account: "work",
      callAccount: "work",
      contextAccount: "other",
      server: "tavily-work",
    })
    assertRefusedUnchanged(unknownActive, unknownActiveSnapshot, /unknown active fixture account/i)
    assert.equal(unknownActive.trace[0]?.contextAccount, "other")
    assert.deepEqual(unknownActive.trace[0]?.arguments, entry.args)

    const missingAccountState = stateWithSentinel()
    const missingAccountSnapshot = structuredClone(missingAccountState)
    const missingAccount = await attempt(entry.tool, entry.args, {
      state: missingAccountState,
      account: "work",
      callAccount: undefined,
      contextAccount: undefined,
      server: "tavily-personal",
    })
    assertRefusedUnchanged(missingAccount, missingAccountSnapshot, /names no account/i)
    assert.equal(missingAccount.trace[0]?.account, undefined)
    assert.equal(missingAccount.trace[0]?.contextAccount, undefined)

    const unknownToolState = stateWithSentinel()
    const unknownToolSnapshot = structuredClone(unknownToolState)
    const unknownTool = await attempt("tavily_unknown", entry.args, { state: unknownToolState })
    assertRefusedUnchanged(unknownTool, unknownToolSnapshot, /no tool tavily_unknown/i)
  }

  const badPayloads: readonly (readonly [keyof typeof TAVILY_RAW_ARGUMENTS, unknown, RegExp])[] = [
    ["tavily_search", { query: "   " }, /blank/i],
    ["tavily_search", { query: "q", max_results: 0 }, /below 1/i],
    ["tavily_search", { query: "q", max_results: 21 }, /above 20/i],
    ["tavily_search", { query: "q", max_results: "3" }, /wrong type/i],
    ["tavily_search", { query: "q", search_depth: "deep" }, /allowed values/i],
    ["tavily_search", { query: "q", start_date: "2026-02-30" }, /real YYYY-MM-DD/i],
    ["tavily_search", { query: "q", start_date: "2026-02-01", end_date: "2026-01-01" }, /after/i],
    ["tavily_search", { query: "q", topic: "news", country: "Germany" }, /general topic/i],
    ["tavily_search", { query: "q", include_usage: true }, /not a declared argument/i],
    ["tavily_search", { query: "q", include_domains: [] }, /too few items/i],
    ["tavily_extract", { urls: [] }, /too few items/i],
    ["tavily_extract", { urls: ["https://example.test/a", "https://example.test/a"] }, /repeats a page/i],
    ["tavily_extract", { urls: ["ftp://example.test/a"] }, /http or https/i],
    ["tavily_extract", { urls: ["https://person:secret@example.test/a"] }, /carries a sign-in/i],
    ["tavily_extract", { urls: ["https://example.test/a"], include_usage: false }, /include_usage must be true/i],
    ["tavily_map", { url: "https://example.test/", limit: 0 }, /below 1/i],
    ["tavily_map", { url: "https://example.test/", limit: 501 }, /above 500/i],
    ["tavily_map", { url: "https://example.test/", instructions: "   " }, /blank/i],
    ["tavily_map", { url: "https://example.test/", select_paths: [] }, /too few items/i],
    ["tavily_map", { url: "https://example.test/", select_paths: ["/docs/\u0007"] }, /control character/i],
    ["tavily_map", { url: "https://example.test/", include_usage: false }, /include_usage must be true/i],
    ["tavily_crawl", { url: "https://example.test/", chunks_per_source: 2 }, /needs .instructions/i],
    ["tavily_crawl", { url: "https://example.test/", include_usage: false }, /include_usage must be true/i],
    ["tavily_research", { input: "   " }, /blank/i],
    ["tavily_research", { input: "task", model: "maxi" }, /allowed values/i],
    ["tavily_research", { input: "task", files: [] }, /too few items/i],
    [
      "tavily_research",
      { input: "task", files: Array.from({ length: 6 }, (_, index) => ({ name: `f${index}.txt`, data: "aGVsbG8=" })) },
      /too many items/i,
    ],
    ["tavily_research", { input: "task", files: [{ name: "a.txt", data: "aGVsbG8=", extra: true }] }, /not a declared argument/i],
    ["tavily_research", { input: "task", files: [{ name: "a.txt", data: "aGVsbG8=", type: "utf8" }] }, /allowed values/i],
    ["tavily_research", { input: "task", files: [{ name: "bad\u0007.txt", data: "aGVsbG8=" }] }, /control character/i],
    ["tavily_research", { input: "task", query: "extra" }, /not a declared argument/i],
  ]
  for (const [tool, args, pattern] of badPayloads) {
    const state = stateWithSentinel()
    const snapshot = structuredClone(state)
    const result = await attempt(tool, args, { state })
    assertRefusedUnchanged(result, snapshot, pattern)
  }

  const malformedState = stateWithSentinel()
  const malformedSnapshot = structuredClone(malformedState)
  const malformedEffects: SyntheticEffectInput[] = []
  for (const badCall of [
    { server: "tavily-work", account: "work", tool: "tavily_search", arguments: null },
    { server: "tavily-work", account: "work", tool: "tavily_search", arguments: "query" },
    { server: "tavily-work", account: "work", tool: "tavily_search", arguments: [], extra: true },
  ]) {
    await assert.rejects(
      () =>
        callTavilyMcp(badCall as never, {
          state: malformedState,
          account: "work",
          credentials: {},
          recordEffect: (effect) => void malformedEffects.push(effect),
        }),
      /UNAVAILABLE:/,
    )
  }
  assert.deepEqual(malformedEffects, [])
  assert.deepEqual(malformedState, malformedSnapshot)
})

test("negative controls fail on a wrong result, account, target, state, rejection, attempt count or permission answer", async () => {
  const tool = "tavily_search"
  const args = TAVILY_RAW_ARGUMENTS[tool]
  const expected = fixture.expectedEffects["mcp:tavily_search"]!
  const state = createTavilyFixtureState()
  const before = structuredClone(state)
  const result = await attempt(tool, args, { state })
  assert.equal(result.ok, true)
  assert.deepEqual(resultProblems(result.output, expectedAnswer(tool, args, 1)), [])
  assert.deepEqual(effectProblems(result.effects, before, result.state, expected), [])

  const actual = result.output as Record<string, unknown>
  assert.notDeepEqual(resultProblems(actual, { ...actual, results: [] }), [])
  assert.notDeepEqual(resultProblems(actual, expectedAnswer(tool, { query: "another" }, 1)), [])
  const effect = result.effects[0]!
  assert.match(effectProblems([effect, effect], before, result.state, expected).join(" "), /not exactly one/)
  assert.match(effectProblems([], before, result.state, expected).join(" "), /not exactly one/)
  assert.match(effectProblems([{ ...effect, operation: "wrong" }], before, result.state, expected).join(" "), /operation/)
  assert.match(effectProblems([{ ...effect, account: "personal" }], before, result.state, expected).join(" "), /account/)
  assert.match(effectProblems([{ ...effect, target: "wrong-target" }], before, result.state, expected).join(" "), /target/)
  const tampered = structuredClone(result.state)
  const ledger = atPath(tampered, ["accounts", "work", "ledger"]).value as Record<string, unknown>[]
  ledger[0]!["target"] = "tampered"
  assert.match(effectProblems(result.effects, before, tampered, expected).join(" "), /state differs/)
  assert.match(effectProblems(result.effects, before, result.state, undefined).join(" "), /no expected effect/)

  const rejectedState = createTavilyFixtureState()
  const rejected = await attempt(tool, { ...args, __undeclared_argument: "sentinel" }, { state: rejectedState })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.attempts, 1)
  assert.deepEqual(rejected.effects, [])
  assert.deepEqual(rejectedState, createTavilyFixtureState())

  assert.equal(tavilyAnswerAsk({ action: "tavily.commit_search", resources: ["*"], probe: "refusal" }), "deny")
  for (const probe of ["normal", "approval", "repeat", "uncertain"] as const) {
    assert.equal(tavilyAnswerAsk({ action: "tavily.commit_search", resources: ["*"], probe }), "approve")
  }
  assert.deepEqual(manifest.sources, [])
  assert.equal(Object.keys(fixture.inputs).some((key) => key.includes("cursor")), false)
})
