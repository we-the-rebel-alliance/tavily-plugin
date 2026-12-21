/** The handlers, driven through their real entry, with a synthetic MCP server list, a synthetic tool list and no host. */
import type { UnguardedAgentsResult } from "@we-the-rebel-alliance/plugin-contract/access"
import type { AccountTelemetry } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Bus } from "@we-the-rebel-alliance/plugin-contract/bus"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor, type HandlerRuntime } from "../../src/handlers/index.ts"
import { manifest, version } from "../../src/manifest.ts"
import type { ServerEntry } from "../../src/provider/client.ts"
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
  tavily_search: { results: [{ title: "An invented page", url: "https://example.com/page", content: "Synthetic excerpt.", score: 0.9 }], response_time: 0.4 },
  tavily_extract: { results: [{ url: "https://example.com/page", raw_content: "Synthetic page text." }], failed_results: [] },
  tavily_map: { base_url: "https://example.com/", results: ["https://example.com/a", "https://example.com/b"], response_time: 0.2 },
  tavily_crawl: { base_url: "https://example.com/", results: [{ url: "https://example.com/a", raw_content: "Synthetic page text." }], response_time: 0.6 },
  tavily_research: { content: "An invented report.", sources: [{ title: "An invented page", url: "https://example.com/page" }] },
}

/** A tool list that records every call and answers the tool's own synthetic result, or the failure it is given. */
interface FakeTools extends ToolHost {
  readonly calls: readonly RecordedCall[]
  /** The tools the host lists, so a test can remove one and prove the plugin refuses rather than guesses. */
  listed(readonly: boolean): readonly string[]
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

/** A runtime with the real manifest, the two invented aliases, an in-memory server list and a synthetic tool list. */
export function runtimeFor(overrides: Partial<HandlerRuntime> = {}): HandlerRuntime {
  return {
    manifest,
    version,
    hostVersion: "2.6.4",
    options: OPTIONS,
    mcp: { list: async () => ({ data: SERVERS }) },
    tool: fakeTools(),
    accountProblems: [],
    accountEvents: SILENT_ACCOUNT_EVENTS,
    ...overrides,
  }
}

/** The bus writer a handler call carries. No method of this plugin emits, so an emit is a test failure. */
const BUS: Bus = {
  emit: async () => {
    throw new Error("this plugin declares no bus event, so nothing may emit")
  },
} as unknown as Bus

/** The call context a handler sees, as `register` builds it. */
function callFor(account: string, overrides: CallOverrides = {}): MethodCall {
  return {
    sessionID: "ses_test",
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
    door: "tool",
  }
}

/** The parts of a call a test overrides: the agent list it answers, the plan a commit carries, or the error it reports. */
interface CallOverrides {
  readonly unguardedAgents?: () => Promise<UnguardedAgentsResult>
  readonly plan?: unknown
}

/** Every method the plugin's own handlers serve. */
type Method = keyof ReturnType<typeof handlersFor>

/** Run one handler with an account and the input `register` would pass; a commit also gets its stored plan. */
export async function run(
  runtime: HandlerRuntime,
  method: Method,
  input: Readonly<Record<string, unknown>>,
  account = "work",
  call: CallOverrides = {},
): Promise<unknown> {
  const handler = handlersFor(runtime)[method]
  if (handler === undefined) throw new Error(`the plugin declares no ${method} handler`)
  return handler.run(input, callFor(account, call))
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
