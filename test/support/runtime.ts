/** The handlers, driven through their real entry, with a synthetic MCP server list, a synthetic tool list and no host. */
import { evaluate, rulesFor, type PermissionRule, type UnguardedAgentsResult } from "@we-the-rebel-alliance/plugin-contract/access"
import type { AccountTelemetry } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Bus } from "@we-the-rebel-alliance/plugin-contract/bus"
import { createMcpActionAllowance, type McpActionAllowance, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor, type HandlerRuntime } from "../../src/handlers/index.ts"
import { manifest, version } from "../../src/manifest.ts"
import type { ServerEntry } from "../../src/provider/client.ts"
import { mcpRoutesFor } from "../../src/mcp-routes.ts"
import type { ToolHost } from "../../src/provider/tools.ts"

/** The five vendor tools, as the manifest's pass-through rows name them: the same names each commit runs. */
const TOOLS = Object.keys(manifest.methods)
  .filter((method) => method.startsWith("mcp:") && method !== "mcp:*")
  .map((method) => method.slice("mcp:".length))

/** A recorder that writes nothing: the tests that do not read the account log keep off the machine's own log. */
const SILENT_ACCOUNT_EVENTS: AccountTelemetry = { record: () => undefined }

/** The options the fixture and the tests use: two invented aliases. */
export const OPTIONS = { accounts: { work: {}, personal: {} } } as const

/** The servers the synthetic runtime reports: both aliases connected. No Tavily server was contacted. */
const SERVERS: readonly ServerEntry[] = [
  { name: "tavily-work", status: { status: "connected" } },
  { name: "tavily-personal", status: { status: "connected" } },
]

/** One recorded call: the alias, the tool's own name, the input it was sent and what it answered. */
interface RecordedCall {
  readonly account: string
  readonly tool: string
  readonly input: Readonly<Record<string, unknown>>
}

/** What one synthetic Tavily tool answered, by the tool's own name. */
type Answers = Readonly<Record<string, unknown>>

/** The default answer of every tool: a synthetic result, inventing nothing about a real search. */
const DEFAULT_ANSWERS: Answers = {
  tavily_search: { results: [{ title: "An invented page", url: "https://example.com/page", content: "Synthetic excerpt.", score: 0.9 }], response_time: 0.4, usage: { credits: 1 } },
  tavily_extract: { results: [{ url: "https://example.com/page", raw_content: "Synthetic page text." }], failed_results: [], usage: { credits: 1 } },
  tavily_map: { base_url: "https://example.com/", results: ["https://example.com/a", "https://example.com/b"], response_time: 0.2, usage: { credits: 1 } },
  tavily_crawl: { base_url: "https://example.com/", results: [{ url: "https://example.com/a", raw_content: "Synthetic page text." }], response_time: 0.6, usage: { credits: 2 } },
  tavily_research: { content: "An invented report.", sources: [{ title: "An invented page", url: "https://example.com/page" }], usage: { credits: 4 } },
}

/** A tool list that records every call and answers the tool's own synthetic result, or the failure it is given. */
interface FakeTools extends ToolHost {
  readonly calls: readonly RecordedCall[]
  /** The tools the host lists, so a test can remove one and prove the plugin refuses rather than guesses. */
  listed(readonly: boolean): readonly string[]
}

/** One permission decision a faithful synthetic host makes for an action in a session. */
export type EffectOf = (sessionID: string | undefined, action: string) => "allow" | "ask" | "deny"

/**
 * Wrap a synthetic tool list with OpenCode 2.6.7's nested permission re-check. Every inner `execute` re-evaluates the
 * action in the calling session and refuses anything but `allow`, so a fake cannot hide a raw MCP deny.
 */
function enforceToolHost(base: ToolHost, effectOf: EffectOf, mcpAllowance?: McpActionAllowance): ToolHost {
  const wrapped = {
    async list() {
      const listed = await base.list()
      return listed.map((tool) => ({
        ...tool,
        async execute(input: unknown, context: unknown) {
          const sessionID = typeof context === "object" && context !== null && "sessionID" in context && typeof (context as { sessionID?: unknown }).sessionID === "string" ? (context as { sessionID: string }).sessionID : undefined
          const id = typeof context === "object" && context !== null && "id" in context && typeof (context as { id?: unknown }).id === "string" ? (context as { id: string }).id : undefined
          const event = { action: tool.id, effect: effectOf(sessionID, tool.id), ...(id === undefined ? {} : { source: { id } }) } as { action: string; effect: "allow" | "ask" | "deny"; source?: { id?: string }; message?: string }
          if (event.effect !== "deny") {
            if (id !== undefined && mcpAllowance?.allows(id, tool.id) === true) event.effect = "allow"
            else if (mcpAllowance?.routeFor(tool.id) !== undefined) event.effect = "deny"
          }
          if (event.effect !== "allow") {
            throw Object.assign(new Error(`${tool.id} is ${event.effect} in this session`), { _tag: "Permission.BlockedError", code: "PERMISSION_DENIED" })
          }
          return tool.execute(input, context as never)
        },
      }))
    },
  } as unknown as ToolHost
  const source = base as unknown as Record<string, unknown>
  const target = wrapped as unknown as Record<string, unknown>
  for (const key of ["calls", "listed"]) {
    if (key in source) {
      Object.defineProperty(target, key, { get: () => source[key], enumerable: true })
    }
  }
  return wrapped
}

/** One synthetic tool list: `answers` replaces a tool's answer, `fail` makes one tool throw, and `without` hides one. */
interface FakeToolOptions {
  readonly answers?: Answers
  readonly fail?: Readonly<Record<string, Error>>
  readonly without?: readonly string[]
}

/**
 * Tavily's own tools, as OpenCode lists them under each alias's server name, with the executor that answers them.
 *
 * The answer a call gives is the object the vendor's tool returns as its `output`, and its text is the JSON of that
 * same object, which is what OpenCode gives a tool result.
 */
export function fakeTools(options: FakeToolOptions = {}): FakeTools {
  const calls: RecordedCall[] = []
  const hidden = new Set(options.without ?? [])
  const answers: Answers = { ...DEFAULT_ANSWERS, ...(options.answers ?? {}) }
  const fail = options.fail ?? {}
  const servers = [["tavily-work", "work"], ["tavily-personal", "personal"], ["tavily", "default"]] as const
  const list = async () =>
    servers.flatMap(([server, alias]) =>
      TOOLS.filter((tool) => !hidden.has(tool)).map((tool) => ({
        id: `${server}_${tool}`,
        name: tool,
        description: "A synthetic Tavily tool.",
        input: { type: "object" },
        execute: async (input: unknown) => {
          calls.push({ account: alias, tool, input: (input ?? {}) as Readonly<Record<string, unknown>> })
          const error = fail[tool]
          if (error !== undefined) throw error
          const answer = answers[tool]
          return { output: answer, content: [{ type: "text" as const, text: JSON.stringify(answer) }] }
        },
      })),
    )
  return {
    calls,
    listed: () => [...TOOLS].filter((tool) => !hidden.has(tool)),
    list,
  } as unknown as FakeTools
}

/** One accepted job in the deterministic local metered provider double. */
interface MeteredJob {
  readonly id: string
  readonly account: string
  readonly server: string
  readonly tool: string
  readonly input: Readonly<Record<string, unknown>>
  readonly credits: number
}

/** What one metered tool answers, including a job whose result settles only after the caller sees a timeout. */
interface MeteredOutcome {
  readonly answer?: unknown
  readonly credits?: number
  readonly lateTimeout?: boolean
}

/** A deterministic local metered stand-in: it counts accepted requests and settled simulated credit units. */
interface MeteredTools extends ToolHost {
  readonly accepted: readonly MeteredJob[]
  readonly settled: readonly MeteredJob[]
  readonly lateResults: readonly { readonly job: MeteredJob; readonly answer: unknown }[]
  /** Accepted provider requests. */
  readonly requests: number
  /** Simulated credit units returned by settled provider results, including late results after a timeout. */
  readonly units: number
  /** Settle every accepted job whose reply was held after its timeout; answers how many settled now. */
  releaseLate(): number
  /** The tools the host lists. */
  listed(readonly: boolean): readonly string[]
}

interface MeteredToolOptions {
  readonly outcomes?: Readonly<Record<string, MeteredOutcome>>
  /** Newly advertised tools the provider lists but the plugin does not review. */
  readonly extraTools?: readonly string[]
}

/** Read whole-number simulated credits from a synthetic response's `usage.credits`, or zero when absent. */
function creditUnitsOf(answer: unknown): number {
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return 0
  const usage = (answer as Record<string, unknown>)["usage"]
  if (typeof usage !== "object" || usage === null || Array.isArray(usage)) return 0
  const credits = (usage as Record<string, unknown>)["credits"]
  return typeof credits === "number" && Number.isSafeInteger(credits) && credits >= 0 ? credits : 0
}

/**
 * A deterministic local metered provider double over the same synthetic two-alias host and five vendor tools.
 *
 * Every accepted job gets a serial id and is counted once in `accepted`. A normal answer settles at once and adds
 * its simulated credit units to `units`; `lateTimeout` rejects the caller as a timeout after accepting the job and
 * holds the provider answer until `releaseLate()` settles it, so a test can independently assert the uncertain
 * result and zero settled units before releasing the late result and replaying the plan. No provider is contacted.
 */
export function meteredTools(options: MeteredToolOptions = {}): MeteredTools {
  const accepted: MeteredJob[] = []
  const settled: MeteredJob[] = []
  const lateResults: { readonly job: MeteredJob; readonly answer: unknown }[] = []
  const pendingLate: { readonly job: MeteredJob; readonly answer: unknown }[] = []
  const outcomes = options.outcomes ?? {}
  const advertised = [...TOOLS, ...(options.extraTools ?? [])]
  const servers = [["tavily-work", "work"], ["tavily-personal", "personal"], ["tavily", "default"]] as const
  let serial = 0
  const list = async () =>
    servers.flatMap(([server, alias]) =>
      advertised.map((tool) => ({
        id: `${server}_${tool}`,
        name: tool,
        description: "A synthetic metered Tavily tool.",
        input: { type: "object" },
        execute: async (input: unknown) => {
          const outcome = outcomes[tool]
          const answer = outcome?.answer ?? DEFAULT_ANSWERS[tool] ?? { tool, synthetic: true }
          const credits = outcome?.credits ?? creditUnitsOf(answer)
          const job: MeteredJob = {
            id: `metered_${++serial}`,
            account: alias,
            server,
            tool,
            input: (input ?? {}) as Readonly<Record<string, unknown>>,
            credits,
          }
          accepted.push(job)
          if (outcome?.lateTimeout === true) {
            pendingLate.push({ job, answer })
            throw Object.assign(new Error("the provider accepted the job and the reply timed out"), { name: "TimeoutError" })
          }
          settled.push(job)
          return { output: answer, content: [{ type: "text" as const, text: JSON.stringify(answer) }] }
        },
      })),
    )
  return {
    accepted,
    settled,
    lateResults,
    list,
    get requests() {
      return accepted.length
    },
    get units() {
      return settled.reduce((total, job) => total + job.credits, 0)
    },
    releaseLate() {
      const released = pendingLate.splice(0)
      for (const item of released) {
        lateResults.push(item)
        settled.push(item.job)
      }
      return released.length
    },
    listed: () => [...advertised],
  } as unknown as MeteredTools
}

/** The default synthetic host's rules: agent base allow plus fenced sessions for preview and commit. */
const PLUGIN_NAME = manifest.plugin.name
const PLAN_METHODS = Object.keys(manifest.methods).filter((method) => method.startsWith("plan_"))
const COMMIT_METHODS = Object.keys(manifest.methods).filter((method) => method.startsWith("commit_"))
const RAW_ACTIONS = ["tavily", "tavily-work", "tavily-personal"].flatMap((server) => TOOLS.map((tool) => `${server}_${tool}`))
const DENY_ALL: PermissionRule = { action: "*", resource: "*", effect: "deny" }
const PREVIEW_FENCE: readonly PermissionRule[] = [DENY_ALL, ...PLAN_METHODS.map((method): PermissionRule => ({ action: `${PLUGIN_NAME}.${method}`, resource: "*", effect: "allow" }))]
const COMMIT_FENCE: readonly PermissionRule[] = [
  DENY_ALL,
  ...COMMIT_METHODS.map((method): PermissionRule => ({ action: `${PLUGIN_NAME}.${method}`, resource: "*", effect: "allow" })),
  ...RAW_ACTIONS.map((action): PermissionRule => ({ action, resource: "*", effect: "allow" })),
]
const BASE_AGENT_RULES: readonly PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  ...rulesFor(manifest, "all", ["default", "work", "personal"]),
]
const DEFAULT_SESSIONS = new Map<string, { readonly agent: string; readonly permissions: readonly PermissionRule[] }>([
  ["ses_preview", { agent: "build", permissions: PREVIEW_FENCE }],
  ["ses_commit", { agent: "build", permissions: COMMIT_FENCE }],
  ["ses_test", { agent: "build", permissions: [] }],
])

/** The rules a default synthetic session sees: agent rules followed by its own session rules. */
function defaultEffectOf(sessionID: string | undefined, action: string): "allow" | "ask" | "deny" {
  const session = DEFAULT_SESSIONS.get(sessionID ?? "")
  if (session === undefined) return "deny"
  return evaluate([...BASE_AGENT_RULES, ...session.permissions], action, "*")
}


/** A runtime with the real manifest, the two invented aliases, an in-memory server list and a permission-enforcing tool list. */
export function runtimeFor(overrides: Partial<HandlerRuntime> = {}, permission?: { readonly effectOf?: EffectOf }): HandlerRuntime {
  const mcpAllowance = overrides.mcpAllowance ?? createMcpActionAllowance({ plugin: manifest.plugin.name, aliases: ["default", "work", "personal"], manifest, routes: mcpRoutesFor(["default", "work", "personal"]) })
  const tool = enforceToolHost(overrides.tool ?? fakeTools(), permission?.effectOf ?? defaultEffectOf, mcpAllowance)
  return {
    manifest,
    version,
    hostVersion: "2.6.7",
    options: OPTIONS,
    mcp: { list: async () => ({ data: SERVERS }) },
    accountProblems: [],
    accountEvents: SILENT_ACCOUNT_EVENTS,
    ...overrides,
    mcpAllowance,
    tool,
  }
}

/** The bus writer a handler call carries. No method of this plugin emits, so an emit is a test failure. */
const BUS: Bus = {
  emit: async () => {
    throw new Error("this plugin declares no bus event, so nothing may emit")
  },
} as unknown as Bus

/** The call context a handler sees, as `register` builds it. */
function callFor(account: string, method: string, overrides: CallOverrides = {}): MethodCall {
  const sessionID = overrides.sessionID ?? (method.startsWith("commit_") ? "ses_commit" : method.startsWith("plan_") ? "ses_preview" : "ses_test")
  return {
    sessionID,
    agent: "build",
    messageID: "msg_test",
    id: "call_test",
    signal: new AbortController().signal,
    progress: async () => undefined,
    account,
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    bus: BUS,
    ...(overrides.plan === undefined ? {} : { plan: overrides.plan }),
    unguardedAgents: overrides.unguardedAgents ?? (async () => ({ ok: true, agents: [] })),
    door: overrides.door ?? "rpc",
  }
}

/** The parts of a call a test overrides: the agent list it answers, the plan a commit carries, or the error it reports. */
interface CallOverrides {
  readonly unguardedAgents?: () => Promise<UnguardedAgentsResult>
  readonly plan?: unknown
  readonly door?: MethodCall["door"]
  readonly sessionID?: string
}

/** Every method the plugin's own handlers serve. */
type Method = keyof ReturnType<typeof handlersFor>

/** One handler table per synthetic runtime, mirroring the one registration a real plugin setup builds. */
const HANDLERS = new WeakMap<HandlerRuntime, ReturnType<typeof handlersFor>>()

/** Run one handler with an account and the input `register` would pass; a commit also gets its stored plan. */
export async function run(
  runtime: HandlerRuntime,
  method: Method,
  input: Readonly<Record<string, unknown>>,
  account = "work",
  call: CallOverrides = {},
): Promise<unknown> {
  let handlers = HANDLERS.get(runtime)
  if (handlers === undefined) {
    handlers = handlersFor(runtime)
    HANDLERS.set(runtime, handlers)
  }
  const handler = handlers[method]
  if (handler === undefined) throw new Error(`the plugin declares no ${method} handler`)
  return handler.run(input, callFor(account, method, call))
}

/** The code and message a call refuses with, or undefined when it answers. */
export async function refusalOfCall(action: () => Promise<unknown>): Promise<{ code: string; message: string } | undefined> {
  try {
    await action()
    return undefined
  } catch (error) {
    if (error instanceof Error && "refusal" in error) {
      const refusal = (error as { refusal: { code: string; message: string } }).refusal
      return { code: refusal.code, message: refusal.message }
    }
    throw error
  }
}
