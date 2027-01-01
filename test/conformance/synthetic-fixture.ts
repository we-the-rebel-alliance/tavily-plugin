/**
 * The programmatic Tavily synthetic provider fixture for plugin-contract conformance.
 *
 * The fixture uses only the public `syntheticProviderFixture(...)` factory and keeps the plugin's pinned contract
 * dependency unchanged. Its state is a per-account ledger of simulated billed calls: a paid call appends one exact
 * charge with the caller's arguments preserved, and the independent expected table declares one target-bearing state
 * transition for each of the five commit methods and each of the five raw MCP tools. The adapter validates the server,
 * account, tool and full vendor request independently of the requested method and the expected table before it mutates
 * state or records one effect.
 *
 * The five provider answers are synthetic and deterministic, including a simulated provider-reported usage credit
 * count that is computed from the arguments rather than copied from the plugin preview. No live Tavily account, site,
 * network, credit or model is reached. Pinned contract v0.8.3's generic host worker lacks the MCP server status shape
 * and the mock MCP tool bridge, so the repository's focused tests drive the same adapter through the public
 * registration harness and the real embedded SDK 2.6.7 host. Newer-kit fixture options and controlled MCP statuses are
 * accepted only when the caller supplies them, and are never used to widen permissions or supply authority.
 */
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import {
  type SyntheticAsk,
  type SyntheticAskDecision,
  type SyntheticEffectInput,
  type SyntheticExpectedEffect,
  type SyntheticMcpCall,
  type SyntheticMcpTool,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
  isTrustedSyntheticFixture,
  syntheticProviderFixture,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { ACTION_INPUTS } from "../../src/handlers/actions.ts"
import { manifest } from "../../src/manifest.ts"
import { serverName } from "../../src/provider/client.ts"

const ALIASES = ["work", "personal"] as const
type Alias = (typeof ALIASES)[number]

const TOOLS = ["tavily_search", "tavily_extract", "tavily_map", "tavily_crawl", "tavily_research"] as const
type Tool = (typeof TOOLS)[number]

const DEFAULT_SERVER = { plugin: manifest.plugin.name }

/** The public newer-kit MCP connection status union, kept local so the pinned dev dependency compiles unchanged. */
export type TavilyMcpStatus =
  | { readonly status: "connected" }
  | { readonly status: "pending" }
  | { readonly status: "disabled" }
  | { readonly status: "failed"; readonly error: string }
  | { readonly status: "needs_auth"; readonly error: string }

/** Optional opt-in newer-kit controls; the pinned factory ignores them and the default fixture omits them. */
export interface TavilyFixtureOptions {
  readonly options?: Readonly<Record<string, unknown>> | undefined
  readonly mcpStatus?: Readonly<Record<string, TavilyMcpStatus>> | undefined
  readonly uncertain?: { readonly method: string } | undefined
}

type TavilySpecExtras = {
  readonly options?: Readonly<Record<string, unknown>> | undefined
  readonly mcpStatus?: Readonly<Record<string, TavilyMcpStatus>> | undefined
}

type TavilyFixtureSpec = SyntheticProviderFixtureSpec & TavilySpecExtras
type TavilyFactory = (spec: TavilyFixtureSpec) => SyntheticProviderFixture

/** The positive plan inputs for every billed action; the plugin normalises these to the exact vendor arguments. */
export const TAVILY_PLAN_INPUTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  plan_search: { query: "Fixture synthetic search query", max_results: 3, search_depth: "basic" },
  plan_extract: { urls: ["https://example.test/fixture/page"], extract_depth: "basic", include_usage: true },
  plan_map: { url: "https://example.test/fixture/", limit: 20, include_usage: true },
  plan_crawl: { url: "https://example.test/fixture/", limit: 10, instructions: "Only the fixture pages", include_usage: true },
  plan_research: { input: "Fixture synthetic research task", model: "mini" },
}

/** The positive raw MCP arguments for every reviewed vendor tool. */
export const TAVILY_RAW_ARGUMENTS: Readonly<Record<Tool, Readonly<Record<string, unknown>>>> = {
  tavily_search: { query: "Fixture raw search query", search_depth: "basic" },
  tavily_extract: { urls: ["https://example.test/fixture/raw-page"], extract_depth: "basic", include_usage: true },
  tavily_map: { url: "https://example.test/fixture/raw/", limit: 10, include_usage: true },
  tavily_crawl: { url: "https://example.test/fixture/raw/", limit: 5, instructions: "Only the raw fixture pages", include_usage: true },
  tavily_research: { input: "Fixture raw research task", model: "mini" },
}

interface CaseSpec {
  readonly method: string
  readonly tool: Tool
  readonly commit?: string
  readonly input: Readonly<Record<string, unknown>>
  readonly vendorInput: Readonly<Record<string, unknown>>
  readonly target: string
  readonly credits: number
}

const PLAN_CASES: readonly CaseSpec[] = [
  {
    method: "plan_search",
    commit: "commit_search",
    tool: "tavily_search",
    input: TAVILY_PLAN_INPUTS["plan_search"]!,
    vendorInput: { query: "Fixture synthetic search query", max_results: 3, search_depth: "basic" },
    target: "Fixture synthetic search query",
    credits: 1,
  },
  {
    method: "plan_extract",
    commit: "commit_extract",
    tool: "tavily_extract",
    input: TAVILY_PLAN_INPUTS["plan_extract"]!,
    vendorInput: { urls: ["https://example.test/fixture/page"], extract_depth: "basic", include_usage: true },
    target: "https://example.test/fixture/page",
    credits: 1,
  },
  {
    method: "plan_map",
    commit: "commit_map",
    tool: "tavily_map",
    input: TAVILY_PLAN_INPUTS["plan_map"]!,
    vendorInput: { url: "https://example.test/fixture/", limit: 20, include_usage: true },
    target: "https://example.test/fixture/",
    credits: 2,
  },
  {
    method: "plan_crawl",
    commit: "commit_crawl",
    tool: "tavily_crawl",
    input: TAVILY_PLAN_INPUTS["plan_crawl"]!,
    vendorInput: { url: "https://example.test/fixture/", limit: 10, instructions: "Only the fixture pages", include_usage: true },
    target: "https://example.test/fixture/",
    credits: 3,
  },
  {
    method: "plan_research",
    commit: "commit_research",
    tool: "tavily_research",
    input: TAVILY_PLAN_INPUTS["plan_research"]!,
    vendorInput: { input: "Fixture synthetic research task", model: "mini" },
    target: "Fixture synthetic research task",
    credits: 12,
  },
]

const RAW_EXPECTED: Readonly<Record<Tool, { readonly target: string; readonly credits: number }>> = {
  tavily_search: { target: "Fixture raw search query", credits: 1 },
  tavily_extract: { target: "https://example.test/fixture/raw-page", credits: 1 },
  tavily_map: { target: "https://example.test/fixture/raw/", credits: 1 },
  tavily_crawl: { target: "https://example.test/fixture/raw/", credits: 3 },
  tavily_research: { target: "Fixture raw research task", credits: 12 },
}

const RAW_CASES: readonly CaseSpec[] = TOOLS.map((tool) => {
  const input = TAVILY_RAW_ARGUMENTS[tool]
  const expected = RAW_EXPECTED[tool]
  return {
    method: `mcp:${tool}`,
    tool,
    input,
    vendorInput: input,
    target: expected.target,
    credits: expected.credits,
  }
})

const INPUTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  plan_search: TAVILY_PLAN_INPUTS["plan_search"]!,
  plan_extract: TAVILY_PLAN_INPUTS["plan_extract"]!,
  plan_map: TAVILY_PLAN_INPUTS["plan_map"]!,
  plan_crawl: TAVILY_PLAN_INPUTS["plan_crawl"]!,
  plan_research: TAVILY_PLAN_INPUTS["plan_research"]!,
  probe: {},
}

const chargeEntity = (account: Alias, tool: Tool, target: string, input: Readonly<Record<string, unknown>>, credits: number): Record<string, unknown> => ({
  id: "charge_1",
  account,
  operation: tool,
  target,
  input: structuredClone(input),
  credits,
})

const expectedFor = (action: CaseSpec): SyntheticExpectedEffect => ({
  operation: action.tool,
  account: "work",
  target: action.target,
  state: {
    path: ["accounts", "work", "ledger"],
    identity: { id: "charge_1" },
    after: chargeEntity("work", action.tool, action.target, action.vendorInput, action.credits),
  },
})

const EXPECTED_EFFECTS: Readonly<Record<string, SyntheticExpectedEffect>> = Object.fromEntries([
  ...PLAN_CASES.map((action) => [action.commit!, expectedFor(action)] as const),
  ...RAW_CASES.map((action) => [action.method, expectedFor(action)] as const),
])

const MCP_TOOLS: readonly SyntheticMcpTool[] = TOOLS.map((tool) => ({
  name: tool,
  mutating: true,
  arguments: structuredClone(TAVILY_RAW_ARGUMENTS[tool]),
}))

/** The initial synthetic state: one empty charge ledger per configured account alias. */
export function createTavilyFixtureState(): Record<string, unknown> {
  return {
    accounts: {
      work: { ledger: [] },
      personal: { ledger: [] },
    },
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function fail(what: string): never {
  throw new Error(`UNAVAILABLE: ${what}. Next step: fix the synthetic Tavily fixture call.`)
}

const aliasOf = (value: unknown, what: string): Alias => {
  if (value !== "work" && value !== "personal") fail(`unknown ${what} ${String(value)}`)
  return value as Alias
}

const hasControl = (text: string): boolean => {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

const byteLength = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value) ?? "").length

function schemaProblems(schema: unknown, value: unknown, path: string): string[] {
  if (!isRecord(schema)) return []
  const types = typeof schema["type"] === "string" ? [schema["type"]] : Array.isArray(schema["type"]) ? schema["type"] : []
  const typeOk = (type: unknown): boolean => {
    switch (type) {
      case "object":
        return isRecord(value)
      case "array":
        return Array.isArray(value)
      case "string":
        return typeof value === "string"
      case "boolean":
        return typeof value === "boolean"
      case "integer":
        return typeof value === "number" && Number.isInteger(value)
      case "number":
        return typeof value === "number" && Number.isFinite(value)
      case "null":
        return value === null
      default:
        return true
    }
  }
  if (types.length > 0 && !types.some(typeOk)) return [`${path} has the wrong type`]
  const problems: string[] = []
  if (Array.isArray(schema["enum"]) && !schema["enum"].some((entry) => JSON.stringify(entry) === JSON.stringify(value))) {
    problems.push(`${path} is not one of the allowed values`)
  }
  if (Object.hasOwn(schema, "const") && JSON.stringify(schema["const"]) !== JSON.stringify(value)) {
    problems.push(`${path} is not the required value`)
  }
  if (typeof value === "string") {
    const minLength = schema["minLength"]
    const maxLength = schema["maxLength"]
    if (typeof minLength === "number" && value.length < minLength) problems.push(`${path} is shorter than ${minLength}`)
    if (typeof maxLength === "number" && value.length > maxLength) problems.push(`${path} is longer than ${maxLength}`)
    if (typeof schema["pattern"] === "string" && !new RegExp(schema["pattern"]).test(value)) problems.push(`${path} does not match its required pattern`)
  }
  if (typeof value === "number") {
    if (typeof schema["minimum"] === "number" && value < schema["minimum"]) problems.push(`${path} is below ${schema["minimum"]}`)
    if (typeof schema["maximum"] === "number" && value > schema["maximum"]) problems.push(`${path} is above ${schema["maximum"]}`)
  }
  if (Array.isArray(value)) {
    if (typeof schema["minItems"] === "number" && value.length < schema["minItems"]) problems.push(`${path} has too few items`)
    if (typeof schema["maxItems"] === "number" && value.length > schema["maxItems"]) problems.push(`${path} has too many items`)
    if (isRecord(schema["items"])) {
      value.forEach((item, index) => {
        problems.push(...schemaProblems(schema["items"], item, `${path}[${index}]`))
      })
    }
  }
  if (isRecord(value) && (types.includes("object") || schema["properties"] !== undefined || schema["required"] !== undefined || schema["additionalProperties"] !== undefined)) {
    const properties = isRecord(schema["properties"]) ? schema["properties"] : {}
    const required = Array.isArray(schema["required"]) ? schema["required"] : []
    for (const key of required) {
      if (typeof key === "string" && !Object.hasOwn(value, key)) problems.push(`${path}.${key} is required`)
    }
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) {
        problems.push(...schemaProblems(properties[key], item, `${path}.${key}`))
      } else if (schema["additionalProperties"] === false) {
        problems.push(`${path}.${key} is not a declared argument`)
      } else if (isRecord(schema["additionalProperties"])) {
        problems.push(...schemaProblems(schema["additionalProperties"], item, `${path}.${key}`))
      }
    }
  }
  return problems
}

const realDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

const urlProblems = (value: unknown, path: string): string[] => {
  if (typeof value !== "string") return [`${path} is not a web address`]
  if (byteLength(value) - 2 > 2048) return [`${path} is over 2048 bytes`]
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return [`${path} is not a web address`]
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [`${path} is not an http or https address`]
  if (parsed.hostname === "") return [`${path} names no host`]
  if (parsed.username !== "" || parsed.password !== "") return [`${path} carries a sign-in`]
  return []
}

function semanticProblems(tool: Tool, args: Readonly<Record<string, unknown>>): string[] {
  const problems: string[] = []
  if ((tool === "tavily_extract" || tool === "tavily_map" || tool === "tavily_crawl") && Object.hasOwn(args, "include_usage") && args["include_usage"] !== true) {
    problems.push("include_usage must be true for a paid Tavily fixture call")
  }
  const nonBlank = (key: string): void => {
    if (typeof args[key] === "string" && (args[key] as string).trim() === "") problems.push(`.${key} is blank`)
  }
  if (tool === "tavily_search") {
    nonBlank("query")
    const start = args["start_date"]
    const end = args["end_date"]
    if (typeof start === "string" && !realDate(start)) problems.push(".start_date is not a real YYYY-MM-DD day")
    if (typeof end === "string" && !realDate(end)) problems.push(".end_date is not a real YYYY-MM-DD day")
    if (typeof start === "string" && typeof end === "string" && start > end) problems.push(".start_date is after .end_date")
    if (args["topic"] === "news" && args["country"] !== undefined) problems.push(".country is supported only for a general topic")
  }
  if (tool === "tavily_extract") {
    const urls = Array.isArray(args["urls"]) ? (args["urls"] as unknown[]) : []
    for (const [index, url] of urls.entries()) problems.push(...urlProblems(url, `.urls[${index}]`))
    if (new Set(urls).size !== urls.length) problems.push(".urls repeats a page")
    if (byteLength(urls) > 20_000) problems.push(".urls is over the 20,000-byte list budget")
    nonBlank("query")
  }
  if (tool === "tavily_map" || tool === "tavily_crawl") {
    problems.push(...urlProblems(args["url"], ".url"))
    nonBlank("instructions")
    for (const key of ["select_paths", "select_domains"]) {
      const list = args[key]
      if (Array.isArray(list) && list.some((entry) => typeof entry === "string" && hasControl(entry))) {
        problems.push(`.${key} carries a control character`)
      }
    }
  }
  if (tool === "tavily_crawl" && args["chunks_per_source"] !== undefined && args["instructions"] === undefined) {
    problems.push(".chunks_per_source needs .instructions")
  }
  if (tool === "tavily_research") {
    nonBlank("input")
    if (Array.isArray(args["files"])) {
      for (const [index, entry] of (args["files"] as unknown[]).entries()) {
        if (!isRecord(entry)) {
          problems.push(`.files[${index}] is not an object`)
          continue
        }
        if (typeof entry["name"] === "string" && hasControl(entry["name"])) problems.push(`.files[${index}].name carries a control character`)
        if (typeof entry["name"] === "string" && entry["name"].trim() === "") problems.push(`.files[${index}].name is blank`)
        if (typeof entry["data"] === "string" && entry["data"].trim() === "") problems.push(`.files[${index}].data is blank`)
      }
    }
  }
  return problems
}

function validateArguments(tool: Tool, args: Readonly<Record<string, unknown>>): string[] {
  return [...schemaProblems(ACTION_INPUTS[tool], args, "$"), ...semanticProblems(tool, args)]
}

/**
 * The independent simulated provider-credit cost for one validated call. It is derived from the call arguments and
 * from this fixture's own deterministic table, never from the plugin's preview or the expected-effects table.
 */
export function simulatedCreditsOf(tool: Tool, args: Readonly<Record<string, unknown>>): number {
  switch (tool) {
    case "tavily_search":
      return args["search_depth"] === "advanced" ? 2 : 1
    case "tavily_extract": {
      const pages = Array.isArray(args["urls"]) ? args["urls"].length : 0
      const per = args["extract_depth"] === "advanced" ? 2 : 1
      return per * Math.max(1, Math.ceil(pages / 5))
    }
    case "tavily_map": {
      const limit = typeof args["limit"] === "number" ? args["limit"] : 50
      const per = args["instructions"] === undefined ? 1 : 2
      return per * Math.max(1, Math.ceil(limit / 10))
    }
    case "tavily_crawl": {
      const limit = typeof args["limit"] === "number" ? args["limit"] : 50
      const mapPer = args["instructions"] === undefined ? 1 : 2
      const extractPer = args["extract_depth"] === "advanced" ? 2 : 1
      const pagesRead = Math.min(limit, 2)
      return mapPer * Math.max(1, Math.ceil(limit / 10)) + extractPer * Math.max(1, Math.ceil(pagesRead / 5))
    }
    case "tavily_research":
      return args["model"] === "pro" ? 30 : args["model"] === "mini" ? 12 : 20
  }
}

function targetOf(tool: Tool, args: Readonly<Record<string, unknown>>): string {
  switch (tool) {
    case "tavily_search":
      return args["query"] as string
    case "tavily_extract":
      return (args["urls"] as readonly string[])[0]!
    case "tavily_map":
    case "tavily_crawl":
      return args["url"] as string
    case "tavily_research":
      return args["input"] as string
  }
}

const basePrefix = (url: string): string => (url.endsWith("/") ? url : `${url}/`)

function answerFor(tool: Tool, args: Readonly<Record<string, unknown>>, credits: number): Record<string, unknown> {
  const usage = { credits }
  switch (tool) {
    case "tavily_search": {
      const query = args["query"] as string
      return {
        results: [
          {
            title: "Fixture synthetic result",
            url: "https://example.test/fixture/result-1",
            content: `Synthetic excerpt for ${query}.`,
            score: 0.9,
          },
        ],
        response_time: 0.25,
        usage,
      }
    }
    case "tavily_extract": {
      const urls = args["urls"] as readonly string[]
      return {
        results: urls.map((url) => ({ url, raw_content: `Synthetic page text for ${url}.` })),
        failed_results: [],
        usage,
      }
    }
    case "tavily_map": {
      const url = args["url"] as string
      const limit = typeof args["limit"] === "number" ? args["limit"] : 50
      const prefix = basePrefix(url)
      return {
        base_url: url,
        results: Array.from({ length: Math.min(limit, 2) }, (_, index) => `${prefix}link-${index + 1}`),
        response_time: 0.2,
        usage,
      }
    }
    case "tavily_crawl": {
      const url = args["url"] as string
      const limit = typeof args["limit"] === "number" ? args["limit"] : 50
      const prefix = basePrefix(url)
      return {
        base_url: url,
        results: Array.from({ length: Math.min(limit, 2) }, (_, index) => ({
          url: `${prefix}page-${index + 1}`,
          raw_content: `Synthetic crawl text for ${prefix}page-${index + 1}.`,
        })),
        response_time: 0.5,
        usage,
      }
    }
    case "tavily_research": {
      const input = args["input"] as string
      return {
        content: `Synthetic research report for ${input}.`,
        sources: [
          { title: "Fixture synthetic source 1", url: "https://example.test/fixture/source-1" },
          { title: "Fixture synthetic source 2", url: "https://example.test/fixture/source-2" },
        ],
        usage,
      }
    }
  }
}

/**
 * The actual fixture adapter. It validates the complete call and full vendor request before any state change,
 * preserves the caller's arguments in the charge and response, appends one exact charge to the account's ledger,
 * records one exact effect, and returns a deterministic synthetic answer with simulated provider-reported credits.
 * State is mutated before `recordEffect`, so an armed uncertain fault records one applied effect and leaves the state
 * changed for the conformance uncertain-path check.
 */
export async function callTavilyMcp(call: SyntheticMcpCall, context: SyntheticProviderContext): Promise<unknown> {
  if (!isRecord(call)) fail("the fixture call is not an object")
  for (const key of Object.keys(call)) {
    if (key !== "server" && key !== "account" && key !== "tool" && key !== "arguments") {
      fail(`the fixture call carries an unknown field ${key}`)
    }
  }
  if (typeof call.server !== "string" || call.server.trim() === "") fail("the fixture call names no server")
  if (typeof call.tool !== "string" || !(TOOLS as readonly string[]).includes(call.tool)) {
    fail(`the synthetic Tavily backend has no tool ${String(call.tool)}`)
  }
  const tool = call.tool as Tool
  if (!isRecord(call.arguments)) fail(`the ${tool} fixture call carries no argument object`)
  const callAccount = call.account === undefined ? undefined : aliasOf(call.account, "fixture account")
  const contextAccount = context.account === undefined ? undefined : aliasOf(context.account, "active fixture account")
  if (callAccount !== undefined && contextAccount !== undefined && callAccount !== contextAccount) {
    fail(`fixture account ${callAccount} does not match active account ${contextAccount}`)
  }
  const account = callAccount ?? contextAccount
  if (account === undefined) fail("the fixture call names no account or active account")
  const alias = account as Alias
  const expectedServer = serverName(DEFAULT_SERVER.plugin, alias)
  if (call.server !== expectedServer) {
    fail(`fixture server ${call.server} does not match account ${alias} (${expectedServer})`)
  }
  if (!isRecord(context.state)) fail("the synthetic provider state is malformed")
  const accounts = context.state["accounts"]
  if (!isRecord(accounts)) return fail("the synthetic provider state is malformed")
  const accountState = accounts[alias]
  if (!isRecord(accountState) || !Array.isArray(accountState["ledger"])) return fail(`the synthetic provider state has no ledger for ${alias}`)
  const ledger = accountState["ledger"] as unknown[]
  const args = structuredClone(call.arguments)
  const problems = validateArguments(tool, args)
  if (problems.length > 0) fail(`invalid ${tool} fixture request: ${problems.join("; ")}`)
  const target = targetOf(tool, args)
  const credits = simulatedCreditsOf(tool, args)
  const usedIds = new Set(ledger.filter(isRecord).map((entry) => entry["id"]))
  let serial = 1
  while (usedIds.has(`charge_${serial}`)) serial += 1
  const entity = {
    id: `charge_${serial}`,
    account: alias,
    operation: tool,
    target,
    input: structuredClone(args),
    credits,
  }
  const answer = answerFor(tool, args, credits)
  ledger.push(entity)
  context.recordEffect({
    operation: tool,
    account: alias,
    target,
    detail: { tool, credits },
  })
  return answer
}

/** Deterministic fake person answer for conformance permission asks. */
export function tavilyAnswerAsk(ask: SyntheticAsk): SyntheticAskDecision {
  return ask.probe === "refusal" ? "deny" : "approve"
}

/** One recorded adapter attempt at the call boundary, before validation or application. */
interface TavilyFixtureAttempt {
  readonly server: string
  readonly account: string | undefined
  readonly tool: string
  readonly arguments: unknown
  ok: boolean
  error?: string | undefined
}

/** A mutable synthetic provider over the fixture state, used by the focused host and budget tests. */
export interface TavilyFixtureProvider {
  readonly state: Record<string, unknown>
  readonly effects: SyntheticEffectInput[]
  readonly attempts: TavilyFixtureAttempt[]
  call(call: SyntheticMcpCall): Promise<unknown>
  reset(): void
}

const resetStateInPlace = (state: Record<string, unknown>): void => {
  for (const key of Object.keys(state)) delete state[key]
  Object.assign(state, createTavilyFixtureState())
}

/** Create a provider callbacks wrapper whose attempts are counted independently of applied effects. */
export function createTavilyFixtureProvider(initialState: Record<string, unknown> = createTavilyFixtureState()): TavilyFixtureProvider {
  const state = initialState
  const effects: SyntheticEffectInput[] = []
  const attempts: TavilyFixtureAttempt[] = []
  const credentials = { work: "synthetic-tavily-work", personal: "synthetic-tavily-personal" }
  return {
    state,
    effects,
    attempts,
    async call(call: SyntheticMcpCall) {
      const snapshot = structuredClone(call) as unknown as Record<string, unknown>
      const attempt = {
        ...snapshot,
        server: call.server,
        account: call.account,
        tool: call.tool,
        arguments: snapshot["arguments"],
        ok: false,
      } as TavilyFixtureAttempt
      attempts.push(attempt)
      const context: SyntheticProviderContext = {
        state,
        ...(call.account === undefined ? {} : { account: call.account }),
        credentials: structuredClone(credentials),
        recordEffect(effect) {
          effects.push(structuredClone(effect) as SyntheticEffectInput)
        },
      }
      try {
        const answer = await callTavilyMcp(call, context)
        attempt.ok = true
        return answer
      } catch (error) {
        attempt.error = error instanceof Error ? error.message : String(error)
        throw error
      }
    },
    reset() {
      resetStateInPlace(state)
      effects.splice(0)
      attempts.splice(0)
    },
  }
}

const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

const deepFreeze = <T>(value: T, seen = new WeakSet<object>()): T => {
  if (typeof value !== "object" || value === null) return value
  if (seen.has(value)) return value
  seen.add(value)
  for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child, seen)
  return Object.freeze(value) as T
}

function invalidFixture(what: string): never {
  throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${what}. Next step: pass the public syntheticProviderFixture factory without changing the spec.`)
}

const requireFromFixture = createRequire(import.meta.url)

interface VerifiedFixture {
  readonly trusted: boolean
  readonly privateSpec?: unknown
}

/** Find the matching contract graph's own verifier from the factory's defining module frames. */
function verifyWithMatchingGraph(factory: TavilyFactory, result: SyntheticProviderFixture): VerifiedFixture {
  if (isTrustedSyntheticFixture(result)) return { trusted: true }
  const paths: string[] = []
  const addPaths = (stack: string): void => {
    for (const match of stack.matchAll(/file:\/\/[^\s)]+/g)) {
      const withoutLocation = match[0].replace(/:\d+(?::\d+)?$/, "")
      try {
        const path = fileURLToPath(withoutLocation)
        if (!paths.includes(path)) paths.push(path)
      } catch {
        // Ignore a non-file stack entry.
      }
    }
  }
  try {
    factory({ plugin: "" } as unknown as TavilyFixtureSpec)
  } catch (error) {
    if (error instanceof Error && typeof error.stack === "string") addPaths(error.stack)
  }
  let matched = false
  for (const path of paths) {
    try {
      const graph = requireFromFixture(path) as Record<string, unknown>
      const trusted = graph["isTrustedSyntheticFixture"]
      if (typeof trusted !== "function") continue
      if ((trusted as (value: unknown) => boolean)(result) !== true) continue
      matched = true
      const specOf = graph["syntheticFixtureSpec"]
      if (typeof specOf === "function") {
        const privateSpec = (specOf as (value: unknown) => unknown)(result)
        if (privateSpec !== undefined) return { trusted: true, privateSpec }
      }
    } catch {
      // Another stack file is not a matching contract graph.
    }
  }
  return matched ? { trusted: true } : { trusted: false }
}

function factoryProblems(factory: TavilyFactory, result: SyntheticProviderFixture, expected: Record<string, unknown>): string[] {
  const verified = verifyWithMatchingGraph(factory, result)
  if (!verified.trusted) return ["the factory returned an untrusted value"]
  const problems: string[] = []
  const compare = (label: string, actual: unknown, wanted: unknown): void => {
    if (canonicalJson(actual) !== canonicalJson(wanted)) problems.push(label)
  }
  compare("plugin", result.plugin, expected["plugin"])
  compare("accounts", result.accounts, expected["accounts"])
  compare("state", result.state, expected["state"])
  compare("inputs", result.inputs, expected["inputs"])
  compare("expectedEffects", result.expectedEffects, expected["expectedEffects"])
  const held = result as unknown as Record<string, unknown>
  if (Object.hasOwn(held, "options")) compare("options", held["options"], expected["options"] ?? {})
  if (Object.hasOwn(held, "mcpStatus")) compare("mcpStatus", held["mcpStatus"], expected["mcpStatus"] ?? {})
  compare("uncertain", result.uncertain, expected["uncertain"])
  if (verified.privateSpec !== undefined) {
    if (!isRecord(verified.privateSpec)) {
      problems.push("private fixture spec")
    } else {
      const privateSpec = verified.privateSpec
      compare("private plugin", privateSpec["plugin"], expected["plugin"])
      compare("private accounts", privateSpec["accounts"], expected["accounts"])
      compare("private state", privateSpec["state"], expected["state"])
      compare("private inputs", privateSpec["inputs"], expected["inputs"])
      compare("private expectedEffects", privateSpec["expectedEffects"], expected["expectedEffects"])
      const privateMcp = isRecord(privateSpec["mcp"]) ? privateSpec["mcp"] : undefined
      compare("private mcp tools", privateMcp?.["tools"], MCP_TOOLS)
      if (privateMcp?.["call"] !== callTavilyMcp) problems.push("private mcp call callback")
      if (privateSpec["answerAsk"] !== tavilyAnswerAsk) problems.push("private answerAsk callback")
      if (Object.hasOwn(privateSpec, "options")) compare("private options", privateSpec["options"], expected["options"] ?? {})
      if (Object.hasOwn(privateSpec, "mcpStatus")) compare("private mcpStatus", privateSpec["mcpStatus"], expected["mcpStatus"] ?? {})
      compare("private uncertain", privateSpec["uncertain"], expected["uncertain"])
    }
  }
  return problems
}

function buildSpec(options: TavilyFixtureOptions): TavilyFixtureSpec {
  return {
    plugin: manifest.plugin.name,
    accounts: [
      { alias: "work", profile: {}, credential: "synthetic-tavily-work" },
      { alias: "personal", profile: {}, credential: "synthetic-tavily-personal" },
    ],
    state: createTavilyFixtureState(),
    inputs: structuredClone(INPUTS),
    expectedEffects: structuredClone(EXPECTED_EFFECTS),
    answerAsk: tavilyAnswerAsk,
    mcp: {
      tools: structuredClone(MCP_TOOLS),
      call: callTavilyMcp,
    },
    ...(options.options === undefined ? {} : { options: structuredClone(options.options) }),
    ...(options.mcpStatus === undefined ? {} : { mcpStatus: structuredClone(options.mcpStatus) }),
    ...(options.uncertain === undefined ? {} : { uncertain: { method: options.uncertain.method } }),
  }
}

/**
 * Build the exact fixture with any public `syntheticProviderFixture` factory, so a caller and a separate conformance
 * run can share this same trusted fixture identity. Newer-kit `options`, `mcpStatus` and `uncertain` controls are
 * opt-in; the default spec passes none of them and never supplies permissions, authority or execution options.
 */
export function createFixture(options?: TavilyFixtureOptions): SyntheticProviderFixture
export function createFixture(factory?: TavilyFactory, options?: TavilyFixtureOptions): SyntheticProviderFixture
export function createFixture(factoryOrOptions: TavilyFactory | TavilyFixtureOptions = syntheticProviderFixture, maybeOptions: TavilyFixtureOptions = {}): SyntheticProviderFixture {
  const isFactory = typeof factoryOrOptions === "function"
  const factory = isFactory ? factoryOrOptions : syntheticProviderFixture
  const options = isFactory ? maybeOptions : factoryOrOptions === undefined ? maybeOptions : factoryOrOptions
  const spec = deepFreeze(buildSpec(options))
  if (spec.mcp?.call !== callTavilyMcp || spec.answerAsk !== tavilyAnswerAsk) {
    return invalidFixture("the pre-factory Tavily fixture callbacks are not the exported adapters")
  }
  const expected = deepFreeze({
    plugin: spec.plugin,
    accounts: structuredClone(spec.accounts ?? []),
    state: structuredClone(spec.state ?? {}),
    inputs: structuredClone(spec.inputs ?? {}),
    expectedEffects: structuredClone(spec.expectedEffects ?? {}),
    ...(spec.options === undefined ? {} : { options: structuredClone(spec.options) }),
    ...(spec.mcpStatus === undefined ? {} : { mcpStatus: structuredClone(spec.mcpStatus) }),
    ...(spec.uncertain === undefined ? {} : { uncertain: { method: spec.uncertain.method } }),
  })
  const result = factory(spec)
  const problems = factoryProblems(factory, result, expected as Record<string, unknown>)
  if (problems.length > 0) {
    invalidFixture(`the injected factory returned a fixture that does not match the immutable pre-factory Tavily expectation (${problems.join(", ")})`)
  }
  return result
}
