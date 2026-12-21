/**
 * Tavily's own MCP tool, run through OpenCode's executor for the alias's server.
 *
 * The vendor's server owns every tool, and OpenCode owns the sign-in: this module finds the tool OpenCode lists for the
 * alias's server (`tavily_tavily_search` for `default`, `tavily-work_tavily_search` for `work`) and runs it with the
 * calling session's own context, so the person's rules for that tool apply to the inner call as they do to a direct
 * one. The plugin never sees a token and never calls Tavily itself.
 *
 * A server that needs a sign-in, a tool the server does not list, and a refused or failed call are each a contract
 * refusal with one next step, and never a passed-through message from the vendor.
 */
import type { Plugin } from "@opencode/plugin"
import { redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { declined, refusal, RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import { findServer, serverEntries, serverName, signalFor, type ServerEntry, type ServerList } from "./client.ts"

/** The host's tool list, which is where OpenCode's executors for the alias's MCP server are. */
export type ToolHost = Pick<Plugin.Context["tool"], "list">

/** One listed tool, as much as a call needs. */
type ListedTool = Awaited<ReturnType<ToolHost["list"]>>[number]

/** What one tool answered: its structured output when it gave one, and the text it carried. */
interface ToolAnswer {
  readonly output?: unknown
  readonly text: string
}

/** The parts of a method call an MCP tool executor needs: the caller's own session, agent and signal. */
interface ToolCall {
  readonly sessionID: string
  readonly agent: string
  readonly messageID: string
  readonly id: string
  readonly signal: AbortSignal
  progress(update?: Readonly<Record<string, unknown>>): Promise<void>
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** The text of a tool result: a string, or the text parts of its content. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content.flatMap((part) => (isRecord(part) && part["type"] === "text" && typeof part["text"] === "string" ? [part["text"]] : [])).join("\n")
}

/** The one line a person reads, redacted and cut to the contract's reason bound. */
function lineOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return redactReason(text.split("\n", 1)[0] ?? "no message")
}

/** The error tag OpenCode's own permission gate throws when it blocks, declines or corrects a call. */
const PERMISSION_DENIALS = new Set(["Permission.BlockedError", "Permission.DeclinedError", "Permission.CorrectedError"])

/**
 * Whether an error is the host's own permission refusal.
 *
 * OpenCode's permission gate throws a tagged error rather than a message, so a blocked or declined inner tool is a
 * person's decision, not a failure of Tavily's server. It keeps `PERMISSION_DENIED`: a caller must not retry it as
 * if the server were down. Only the host's own tags count, so a vendor message that happens to say "denied" stays a
 * vendor failure.
 */
function isPermissionDenial(error: unknown, line: string): boolean {
  if (typeof error === "object" && error !== null) {
    const held = error as { readonly _tag?: unknown; readonly code?: unknown; readonly data?: { readonly code?: unknown } }
    const tags = [held._tag, held.code, held.data?.code]
    if (tags.some((tag) => typeof tag === "string" && (PERMISSION_DENIALS.has(tag) || tag === "PERMISSION_DENIED"))) return true
  }
  return [...PERMISSION_DENIALS].some((tag) => line.startsWith(tag))
}

/** The executor context OpenCode's MCP tool expects, from the method call that is running. */
function contextOf(call: ToolCall): never {
  return {
    sessionID: call.sessionID,
    agent: call.agent,
    messageID: call.messageID,
    id: call.id,
    signal: call.signal,
    progress: call.progress,
  } as never
}

/** The refusal a server's own state gives: a needed sign-in is its own code, every other state is unavailable now. */
function stateRefusal(name: string, entry: ServerEntry | undefined): never {
  const signal = signalFor(entry)
  if (signal.state === "needs_sign_in") {
    throw new RegisterError(
      refusal("NEEDS_SIGN_IN", `the ${name} server needs a Tavily sign-in`, "Sign in to that account through OpenCode's MCP sign-in, then plan the call again."),
    )
  }
  const reason = signal.state === "error" ? `: ${signal.reason}` : ""
  throw new RegisterError(
    refusal("UNAVAILABLE", `the ${name} server cannot answer now${reason}`, "Read status, then plan the call again once the alias is ready."),
  )
}

/**
 * One Tavily tool of the alias's server, run with the call's context.
 *
 * The server's state is read first, so a needed sign-in is `NEEDS_SIGN_IN` rather than a tool OpenCode happens not to
 * list. A tool the server does not offer is `UNAVAILABLE`, naming the tool, because a host tool this plugin cannot see
 * is never guessed at.
 */
export async function callTavilyTool(
  host: ToolHost,
  mcp: ServerList,
  plugin: string,
  alias: string,
  tool: string,
  input: Readonly<Record<string, unknown>>,
  call: ToolCall,
): Promise<ToolAnswer> {
  const name = serverName(plugin, alias)
  const entries = await serverEntries(mcp).catch(() => [] as readonly ServerEntry[])
  const entry = findServer(entries, name)
  if (entry === undefined || entry.status.status !== "connected") stateRefusal(name, entry)

  const id = `${name}_${tool}`
  const listed = await host.list()
  const executor: ListedTool | undefined = listed.find((candidate) => candidate.id === id)
  if (executor === undefined) {
    throw new RegisterError(
      refusal("UNAVAILABLE", `the ${name} server lists no ${tool}`, "Read status, then try again; if the tool stays missing, update the plugin."),
    )
  }

  call.signal.throwIfAborted()
  let result: Awaited<ReturnType<ListedTool["execute"]>>
  try {
    result = await executor.execute(input as never, contextOf(call))
  } catch (error) {
    if (call.signal.aborted) {
      throw new RegisterError(refusal("UNAVAILABLE", `Tavily's ${tool} was cancelled before it answered`, "Plan the call again when you are ready to spend the credits."))
    }
    const line = lineOf(error)
    if (isPermissionDenial(error, line)) {
      throw new RegisterError(declined(`Tavily's ${tool} was not run: the session's rules refused it (${line})`))
    }
    if (/\b(?:401|403)\b|authori[sz]|forbidden|sign.?in/i.test(line)) {
      throw new RegisterError(refusal("NEEDS_SIGN_IN", `Tavily's ${tool} refused the account's sign-in: ${line}`, "Sign in to that account again, then plan the call."))
    }
    if (/rate.?limit|too many requests|\b429\b/i.test(line)) {
      throw new RegisterError(refusal("RATE_LIMITED", `Tavily's ${tool} hit Tavily's rate limit: ${line}`, "Wait a minute, then plan the call again."))
    }
    throw new RegisterError(refusal("UNAVAILABLE", `Tavily's ${tool} failed: ${line}`, "Try again; if it keeps failing, read the plugin's status."))
  }
  return { ...(result.output === undefined ? {} : { output: result.output }), text: textOf(result.content) }
}
