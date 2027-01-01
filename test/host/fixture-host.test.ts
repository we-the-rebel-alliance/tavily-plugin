/**
 * The programmatic Tavily synthetic fixture on the real embedded OpenCode 2.6.7 host.
 *
 * The exact packed tarball entry is byte-compared with the committed bundle, then activated against a pair of counted
 * loopback MCP fixtures that delegate every vendor tool to the fixture adapter. All five billed plan and commit pairs
 * and all five raw MCP routes run through the registered SDK doors with exact attempted calls, server and alias
 * consistency, complete ledger transitions, exact responses and simulated credit usage. Explicit permission decline,
 * actual once approval, replay with zero second attempts, cross-account routing, the opt-in credit budget guard and an
 * ambiguous lost reply are all counted independently of the fixture's expected table. No real Tavily service, credit,
 * site or model is reached.
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { fileURLToPath } from "node:url"
import { createCreditBudgetedCaller } from "../../src/budget.ts"
import { manifest, version } from "../../src/manifest.ts"
import { serverName } from "../../src/provider/client.ts"
import { activate } from "../support/host.ts"
import { startLoopbackMcp } from "../support/loopback-mcp.ts"
import {
  createFixture,
  createTavilyFixtureProvider,
  createTavilyFixtureState,
  TAVILY_PLAN_INPUTS,
  TAVILY_RAW_ARGUMENTS,
  type TavilyFixtureProvider,
} from "../conformance/synthetic-fixture.ts"

const REPOSITORY = fileURLToPath(new URL("../..", import.meta.url))
const PACKAGE_VERSION = (JSON.parse(readFileSync(join(REPOSITORY, "package.json"), "utf8")) as { readonly version: string }).version
const ALIASES = ["work", "personal"] as const
type Alias = (typeof ALIASES)[number]
const TOOLS = ["tavily_search", "tavily_extract", "tavily_map", "tavily_crawl", "tavily_research"] as const
type Tool = (typeof TOOLS)[number]
const TOOL_OF_ACTION: Readonly<Record<string, Tool>> = {
  "tavily.search": "tavily_search",
  "tavily.extract": "tavily_extract",
  "tavily.map": "tavily_map",
  "tavily.crawl": "tavily_crawl",
  "tavily.research": "tavily_research",
}

const EXPECTED_CEILINGS: Readonly<Record<string, number>> = {
  "tavily.search": 1,
  "tavily.extract": 1,
  "tavily.map": 2,
  "tavily.crawl": 4,
  "tavily.research": 110,
}

let packed: { readonly pluginEntry: string; readonly expectedVersion: string; readonly cleanup: () => void } | undefined

before(() => {
  packed = packedPlugin()
})

after(() => {
  packed?.cleanup()
  packed = undefined
})

function packedPlugin(): { readonly pluginEntry: string; readonly expectedVersion: string; readonly cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "tavily-fixture-packed-"))
  try {
    const output = execFileSync("npm", ["pack", "--json", "--pack-destination", root], { cwd: REPOSITORY, encoding: "utf8" })
    const [entry] = JSON.parse(output) as readonly { readonly filename: string; readonly version: string }[]
    assert.ok(entry !== undefined, "npm pack answers one tarball")
    assert.equal(entry.version, PACKAGE_VERSION, "the packed tarball is the current package version")
    execFileSync("tar", ["-xzf", join(root, entry.filename), "-C", root], { stdio: "pipe" })
    symlinkSync(join(REPOSITORY, "node_modules"), join(root, "node_modules"), "dir")
    const manifestFile = JSON.parse(readFileSync(join(root, "package", "package.json"), "utf8")) as { readonly version: string }
    assert.equal(manifestFile.version, PACKAGE_VERSION)
    const pluginEntry = join(root, "package", "dist", "index.js")
    const packedBytes = readFileSync(pluginEntry)
    const distBytes = readFileSync(join(REPOSITORY, "dist", "index.js"))
    assert.equal(packedBytes.length, distBytes.length, "the packed entry has the committed bundle's exact length")
    assert.equal(
      createHash("sha256").update(packedBytes).digest("hex"),
      createHash("sha256").update(distBytes).digest("hex"),
      "the packed entry is byte-identical to the committed dist/index.js",
    )
    assert.equal(packedBytes.equals(distBytes), true)
    return {
      pluginEntry,
      expectedVersion: manifestFile.version,
      cleanup: () => rmSync(root, { recursive: true, force: true }),
    }
  } catch (error) {
    rmSync(root, { recursive: true, force: true })
    throw error
  }
}

interface RpcResult {
  readonly ok: boolean
  readonly answer?: unknown
  readonly code?: string
  readonly message?: string
}

async function rpc(
  run: Awaited<ReturnType<typeof activate>>,
  method: string,
  input: unknown,
  sessionID = run.sessionID,
): Promise<RpcResult> {
  try {
    const answer = await run.host.rpc.call({
      rpcID: run.pluginID,
      method,
      input: { sessionID, input },
      location: { directory: run.directory },
    })
    return { ok: true, answer: answer.output }
  } catch (error) {
    const held = error as { readonly message?: unknown; readonly data?: { readonly code?: unknown; readonly message?: unknown }; readonly code?: unknown }
    const message = [held?.message, held?.data?.message].filter((part): part is string => typeof part === "string").join(" ")
    const code =
      typeof held?.data?.code === "string"
        ? held.data.code
        : typeof held?.code === "string"
          ? held.code
          : (/^([A-Z][A-Z0-9_]+):/.exec(typeof held?.message === "string" ? held.message : "")?.[1] ?? "UNAVAILABLE")
    return { ok: false, code, message }
  }
}

async function newSession(run: Awaited<ReturnType<typeof activate>>, permissions: readonly Record<string, unknown>[]): Promise<string> {
  const created = await run.host.sessions.create({ location: { directory: run.directory }, agent: "build", permissions })
  return created.id
}

async function waitForPermission(
  run: Awaited<ReturnType<typeof activate>>,
  sessionID: string,
  action: string,
  seen: Set<string>,
): Promise<{ readonly id: string; readonly action: string; readonly resources: readonly string[]; readonly metadata?: Readonly<Record<string, unknown>> }> {
  const deadline = Date.now() + 10_000
  for (;;) {
    const requests = await run.permissionRequests(sessionID)
    const found = requests.find((request) => request.action === action && !seen.has(request.id))
    if (found !== undefined) {
      seen.add(found.id)
      return found
    }
    if (Date.now() >= deadline) throw new Error(`the host held no permission request for ${action}; saw ${JSON.stringify(requests)}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

async function methodToolId(run: Awaited<ReturnType<typeof activate>>, method: string): Promise<string> {
  const tools = await run.listTools()
  const found = tools.find((tool) => tool.name === method) ?? tools.find((tool) => tool.id === `tavily_${method}`)
  if (found === undefined) throw new Error(`the host listed no tool for ${method}; saw ${tools.map((tool) => `${tool.id}:${tool.name}`).join(", ")}`)
  return found.id
}

async function waitForTools(run: Awaited<ReturnType<typeof activate>>, ids: readonly string[]): Promise<void> {
  const deadline = Date.now() + 15_000
  for (;;) {
    const tools = await run.listTools()
    const listed = new Set(tools.map((tool) => tool.id))
    if (ids.every((id) => listed.has(id))) return
    if (Date.now() >= deadline) {
      throw new Error(`the host listed no tools ${ids.filter((id) => !listed.has(id)).join(", ")}; saw ${tools.map((tool) => tool.id).join(", ")}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

function expectedAnswer(tool: Tool, args: Readonly<Record<string, unknown>>, credits: number): unknown {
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
    case "tavily_research":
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

const creditsOf = (method: string): number => {
  const after = fixture.expectedEffects[method]?.state.after as Record<string, unknown> | undefined
  const credits = after?.["credits"]
  assert.ok(typeof credits === "number" && Number.isSafeInteger(credits), `${method} declares simulated credits`)
  return credits
}

interface FixtureHost {
  readonly run: Awaited<ReturnType<typeof activate>>
  readonly provider: TavilyFixtureProvider
  readonly workMcp: Awaited<ReturnType<typeof startLoopbackMcp>>
  readonly personalMcp: Awaited<ReturnType<typeof startLoopbackMcp>>
  armFailure(alias: Alias, tool: Tool): void
  close(): Promise<void>
}

async function startFixtureHost(pluginEntry: string, access = "all"): Promise<FixtureHost> {
  const provider = createTavilyFixtureProvider()
  let failure: { readonly alias: Alias; readonly tool: Tool } | undefined
  const callFor = (alias: Alias) => async (tool: string, args: Readonly<Record<string, unknown>>): Promise<unknown> => {
    const answer = await provider.call({ server: serverName(manifest.plugin.name, alias), account: alias, tool, arguments: args })
    if (failure?.alias === alias && failure.tool === tool) {
      failure = undefined
      throw new Error("request timed out")
    }
    return answer
  }
  const workMcp = await startLoopbackMcp({ tools: TOOLS, call: callFor("work") })
  const personalMcp = await startLoopbackMcp({ tools: TOOLS, call: callFor("personal") })
  const urls = new Map([
    [serverName(manifest.plugin.name, "work"), workMcp.url],
    [serverName(manifest.plugin.name, "personal"), personalMcp.url],
  ])
  const run = await activate(
    { accounts: { work: {}, personal: {} }, access },
    {
      pluginEntry,
      rewriteServer: (name, config) => {
        const url = urls.get(name)
        if (url === undefined) throw new Error(`the fixture host registered an unexpected server ${name}`)
        return { ...config, url, oauth: false, protocol: "legacy" }
      },
    },
  )
  const ids = ALIASES.flatMap((alias) => TOOLS.map((tool) => `${serverName(manifest.plugin.name, alias)}_${tool}`))
  await waitForTools(run, ids)
  return {
    run,
    provider,
    workMcp,
    personalMcp,
    armFailure(alias, tool) {
      failure = { alias, tool }
    },
    async close() {
      await Promise.allSettled([run.close(), workMcp.close(), personalMcp.close()])
    },
  }
}

function expectedLedgerEntry(alias: Alias, tool: Tool, target: string, input: Readonly<Record<string, unknown>>, credits: number): Record<string, unknown> {
  return { id: "charge_1", account: alias, operation: tool, target, input: structuredClone(input), credits }
}

const totalCalls = (mcp: Awaited<ReturnType<typeof startLoopbackMcp>>): number =>
  Object.values(mcp.toolCalls()).reduce((total, count) => total + count, 0)

async function refusalCodeOf(action: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await action()
    return undefined
  } catch (error) {
    if (!(error instanceof Error)) throw error
    const held = (error as Error & { readonly refusal?: { readonly code?: string } }).refusal?.code
    if (held !== undefined) return held
    return /^([A-Z][A-Z0-9_]+):/.exec(error.message)?.[1]
  }
}

test("the byte-checked packed entry drives all five plan and commit pairs and all raw MCP routes with exact effects and attempts", { timeout: 180_000 }, async () => {
  assert.ok(packed !== undefined)
  const host = await startFixtureHost(packed.pluginEntry)
  const { run, provider, workMcp, personalMcp } = host
  try {
    const status = await rpc(run, "status", {})
    assert.equal(status.ok, true, status.message)
    const statusAnswer = status.answer as Record<string, unknown>
    assert.equal(statusAnswer["version"], packed.expectedVersion)
    assert.equal(statusAnswer["version"], version)
    for (const alias of ALIASES) {
      const probe = await rpc(run, "probe", { account: alias })
      assert.equal(probe.ok, true, probe.message)
      const answer = probe.answer as Record<string, unknown>
      assert.equal(answer["account"], alias)
      assert.equal(answer["trust"], "untrusted")
      assert.deepEqual(answer["owner"], {
        id: `mcp:${serverName(manifest.plugin.name, alias)}`,
        label: `Tavily (${alias})`,
        verified: false,
      })
    }

    for (const action of manifest.actions) {
      const tool = TOOL_OF_ACTION[action.id]!
      const expected = fixture.expectedEffects[action.commit]!
      const vendorInput = (expected.state.after as Record<string, unknown>)["input"] as Readonly<Record<string, unknown>>
      const credits = creditsOf(action.commit)
      const ceiling = EXPECTED_CEILINGS[action.id]!
      provider.reset()
      const before: Record<string, unknown> = structuredClone(provider.state)
      const workBase = totalCalls(workMcp)
      const personalBase = totalCalls(personalMcp)
      const previewResult = await rpc(run, action.preview, { account: "work", ...TAVILY_PLAN_INPUTS[action.preview] })
      assert.equal(previewResult.ok, true, `${action.id}: ${previewResult.message}`)
      const preview = previewResult.answer as Record<string, unknown>
      const planId = preview["planId"]
      assert.equal(typeof planId, "string")
      assert.equal(preview["method"], action.commit)
      assert.equal(preview["trust"], "untrusted")
      const output = preview["output"] as Record<string, unknown>
      assert.equal(output["account"], "work")
      assert.equal(output["tool"], tool)
      assert.equal(output["trust"], "untrusted")
      assert.deepEqual(output["input"], vendorInput)
      const cost = preview["cost"] as Record<string, unknown>
      assert.equal(cost["kind"], "unknown")
      assert.equal(cost["unit"], "credits")
      assert.equal(cost["limit"], ceiling)
      assert.equal("usd_micros" in cost, false)
      const creditCost = output["credit_cost"] as Record<string, unknown>
      assert.equal(creditCost["kind"], "provider-credits")
      assert.equal(creditCost["maxCredits"], ceiling)
      assert.equal((creditCost["price"] as Record<string, unknown>)["status"], "unknown")
      assert.equal((creditCost["price"] as Record<string, unknown>)["usdPerCredit"], null)
      assert.equal((creditCost["schedule"] as Record<string, unknown>)["status"], "unverified")
      assert.equal((creditCost["schedule"] as Record<string, unknown>)["source"], null)
      assert.equal((creditCost["schedule"] as Record<string, unknown>)["retrievedOn"], null)
      assert.ok((preview["changes"] as readonly string[]).length > 0)
      assert.equal((preview["reaches"] as readonly { id: string }[])[0]?.id, "tavily-account:work")
      assert.equal(provider.attempts.length, 0, `${action.id} preview reached no provider`)
      assert.equal(provider.effects.length, 0, `${action.id} preview recorded no effect`)
      assert.deepEqual(provider.state, before, `${action.id} preview changed state`)
      assert.equal(totalCalls(workMcp) + totalCalls(personalMcp), workBase + personalBase)

      const commitResult = await rpc(run, action.commit, { planId })
      assert.equal(commitResult.ok, true, `${action.id} commit: ${commitResult.message}`)
      const commit = commitResult.answer as Record<string, unknown>
      assert.equal(commit["trust"], "untrusted")
      const committed = commit["output"] as Record<string, unknown>
      assert.equal(committed["account"], "work")
      assert.equal(committed["tool"], tool)
      assert.equal(committed["trust"], "untrusted")
      assert.deepEqual(committed["input"], vendorInput)
      assert.deepEqual(committed["result"], expectedAnswer(tool, vendorInput, credits), `${action.id} exact synthetic response`)
      assert.deepEqual(committed["usage"], {
        source: "provider-reported",
        unit: "credits",
        credits,
        maxCredits: ceiling,
        withinBound: credits <= ceiling,
        hostSettlement: "not-claimed",
      })
      const expectedEntry = expectedLedgerEntry("work", tool, expected.target, vendorInput, credits)
      assert.deepEqual(provider.state, { accounts: { work: { ledger: [expectedEntry] }, personal: { ledger: [] } } }, `${action.id} complete state`)
      assert.deepEqual(provider.effects, [{ operation: tool, account: "work", target: expected.target, detail: { tool, credits } }], `${action.id} effect`)
      assert.deepEqual(provider.attempts, [{ server: "tavily-work", account: "work", tool, arguments: vendorInput, ok: true }], `${action.id} exact attempt`)
      assert.equal(totalCalls(workMcp), workBase + 1, `${action.id} one work loopback call`)
      assert.equal(totalCalls(personalMcp), personalBase, `${action.id} no personal loopback call`)

      const afterState = structuredClone(provider.state)
      const replays = await rpc(run, action.commit, { planId })
      assert.equal(replays.ok, true, `${action.id} replay: ${replays.message}`)
      assert.deepEqual(replays.answer, commitResult.answer, `${action.id} replay answers the same result`)
      assert.deepEqual(provider.state, afterState, `${action.id} replay changed state`)
      assert.equal(provider.attempts.length, 1, `${action.id} replay made no second attempt`)
      assert.equal(provider.effects.length, 1, `${action.id} replay recorded no second effect`)
      assert.equal(totalCalls(workMcp) + totalCalls(personalMcp), workBase + personalBase + 1, `${action.id} replay made no second backend call`)
    }

    // Positive personal routing and negative cross-account routing.
    provider.reset()
    const personalTool = TOOL_OF_ACTION["tavily.map"]!
    const workCallsBeforePersonal = totalCalls(workMcp)
    const personalPreview = await rpc(run, "plan_map", { account: "personal", ...TAVILY_PLAN_INPUTS["plan_map"] })
    assert.equal(personalPreview.ok, true, personalPreview.message)
    const personalPlanId = (personalPreview.answer as Record<string, unknown>)["planId"] as string
    const personalCommit = await rpc(run, "commit_map", { planId: personalPlanId })
    assert.equal(personalCommit.ok, true, personalCommit.message)
    const personalExpectedInput = (fixture.expectedEffects["commit_map"]!.state.after as Record<string, unknown>)["input"] as Readonly<Record<string, unknown>>
    assert.deepEqual(provider.state, {
      accounts: {
        work: { ledger: [] },
        personal: { ledger: [expectedLedgerEntry("personal", personalTool, "https://example.test/fixture/", personalExpectedInput, 2)] },
      },
    })
    assert.deepEqual(provider.attempts, [
      { server: "tavily-personal", account: "personal", tool: personalTool, arguments: personalExpectedInput, ok: true },
    ])
    assert.equal(totalCalls(workMcp), workCallsBeforePersonal)

    provider.reset()
    const negativePreview = await rpc(run, "plan_search", { account: "work", ...TAVILY_PLAN_INPUTS["plan_search"] })
    assert.equal(negativePreview.ok, true, negativePreview.message)
    const negativePlanId = (negativePreview.answer as Record<string, unknown>)["planId"] as string
    const extraField = await rpc(run, "commit_search", { planId: negativePlanId, account: "personal" })
    assert.equal(extraField.ok, false, "a commit refuses an extra account field")
    assert.equal(provider.attempts.length, 0)
    assert.deepEqual(provider.effects, [])
    assert.deepEqual(provider.state, createTavilyFixtureState())
    const unknownAccount = await rpc(run, "plan_search", { account: "other", ...TAVILY_PLAN_INPUTS["plan_search"] })
    assert.equal(unknownAccount.ok, false)
    assert.equal(unknownAccount.code, "ACCOUNT_UNKNOWN")
    assert.equal(provider.attempts.length, 0)
    assert.deepEqual(provider.state, createTavilyFixtureState())

    // Every raw MCP route for both aliases, through the real host's ToolService door.
    for (const alias of ALIASES) {
      for (const tool of TOOLS) {
        provider.reset()
        const expected = fixture.expectedEffects[`mcp:${tool}`]!
        const args = TAVILY_RAW_ARGUMENTS[tool]
        const credits = creditsOf(`mcp:${tool}`)
        const server = serverName(manifest.plugin.name, alias)
        const id = `${server}_${tool}`
        const workBase = totalCalls(workMcp)
        const personalBase = totalCalls(personalMcp)
        const outcome = await run.callTool(id, args, { sessionID: run.sessionID, callID: `call_raw_${alias}_${tool}` })
        assert.equal(outcome.ok, true, `${alias} ${tool}: ${outcome.ok ? "" : outcome.message}`)
        assert.deepEqual(outcome.ok ? outcome.output : undefined, expectedAnswer(tool, args, credits), `${alias} ${tool} exact response`)
        const expectedEntry = expectedLedgerEntry(alias, tool, expected.target, args, credits)
        const other: Alias = alias === "work" ? "personal" : "work"
        assert.deepEqual(provider.state, {
          accounts: {
            [alias]: { ledger: [expectedEntry] },
            [other]: { ledger: [] },
          },
        }, `${alias} ${tool} complete state`)
        assert.deepEqual(provider.effects, [{ operation: tool, account: alias, target: expected.target, detail: { tool, credits } }], `${alias} ${tool} effect`)
        assert.deepEqual(provider.attempts, [{ server, account: alias, tool, arguments: args, ok: true }], `${alias} ${tool} attempt`)
        assert.equal(totalCalls(workMcp), workBase + (alias === "work" ? 1 : 0), `${alias} ${tool} work calls`)
        assert.equal(totalCalls(personalMcp), personalBase + (alias === "personal" ? 1 : 0), `${alias} ${tool} personal calls`)
      }
    }
  } finally {
    await host.close()
  }
})

test("the packed host proves explicit decline, actual approval, replay, opt-in budget limits and an ambiguous lost reply", { timeout: 180_000 }, async () => {
  assert.ok(packed !== undefined)
  const host = await startFixtureHost(packed.pluginEntry)
  const { run, provider, workMcp, personalMcp } = host
  try {
    const allow = run.sessionID
    provider.reset()
    const preview = await rpc(run, "plan_search", { account: "work", ...TAVILY_PLAN_INPUTS["plan_search"] }, allow)
    assert.equal(preview.ok, true, preview.message)
    const planId = (preview.answer as Record<string, unknown>)["planId"] as string
    const expected = fixture.expectedEffects["commit_search"]!
    const vendorInput = (expected.state.after as Record<string, unknown>)["input"] as Readonly<Record<string, unknown>>
    const credits = creditsOf("commit_search")

    const asked = new Set<string>()
    const commitToolId = await methodToolId(run, "commit_search")
    const askReject = await newSession(run, [{ action: "tavily.commit_search", resource: "*", effect: "ask" }])
    const rejecting = run.callTool(commitToolId, { planId }, { sessionID: askReject, callID: "call_commit_reject" })
    const firstRequest = await waitForPermission(run, askReject, "tavily.commit_search", asked)
    assert.equal(firstRequest.action, "tavily.commit_search")
    await run.replyPermission(askReject, firstRequest.id, "reject")
    const refused = await rejecting
    assert.equal(refused.ok, false, "a declined commit is refused")
    assert.match(refused.ok ? "" : refused.message, /PERMISSION_DENIED|declined/i)
    assert.equal(provider.attempts.length, 0, "a declined commit makes no provider attempt")
    assert.deepEqual(provider.effects, [], "a declined commit records no effect")
    assert.deepEqual(provider.state, createTavilyFixtureState(), "a declined commit leaves state unchanged")
    assert.equal(totalCalls(workMcp) + totalCalls(personalMcp), 0)
    const askApprove = await newSession(run, [{ action: "tavily.commit_search", resource: "*", effect: "ask" }])
    const approving = rpc(run, "commit_search", { planId }, askApprove)
    const secondRequest = await waitForPermission(run, askApprove, "tavily.commit_search", asked)
    await run.replyPermission(askApprove, secondRequest.id, "once")
    const approved = await approving
    assert.equal(approved.ok, true, approved.message)
    assert.equal(provider.attempts.length, 1, "an approved commit makes exactly one provider attempt")
    assert.equal(provider.effects.length, 1, "an approved commit records exactly one effect")
    assert.deepEqual(provider.state, {
      accounts: { work: { ledger: [expectedLedgerEntry("work", "tavily_search", expected.target, vendorInput, credits)] }, personal: { ledger: [] } },
    })
    const approvedAnswer = approved.answer
    const approvedState = structuredClone(provider.state)

    const replay = await rpc(run, "commit_search", { planId }, allow)
    assert.equal(replay.ok, true, replay.message)
    assert.deepEqual(replay.answer, approvedAnswer, "a completed plan replay answers the first result")
    assert.equal(provider.attempts.length, 1, "a completed plan replay makes no second attempt")
    assert.equal(provider.effects.length, 1)
    assert.deepEqual(provider.state, approvedState)
    assert.equal(totalCalls(workMcp) + totalCalls(personalMcp), 1)

    const replayAsk = await newSession(run, [{ action: "tavily.commit_search", resource: "*", effect: "ask" }])
    const replayPending = run.callTool(commitToolId, { planId }, { sessionID: replayAsk, callID: "call_commit_replay_reject" })
    const replayRequest = await waitForPermission(run, replayAsk, "tavily.commit_search", asked)
    await run.replyPermission(replayAsk, replayRequest.id, "reject")
    const replayRefused = await replayPending
    assert.equal(replayRefused.ok, false)
    assert.match(replayRefused.ok ? "" : replayRefused.message, /PERMISSION_DENIED|declined/i)
    assert.equal(provider.attempts.length, 1)
    assert.equal(provider.effects.length, 1)
    assert.deepEqual(provider.state, approvedState)

    // The opt-in caller budget enforces below/at/above each previewed ceiling and reconciles simulated usage.
    const callAsRpc = async (method: string, input?: Readonly<Record<string, unknown>>): Promise<unknown> => {
      const result = await rpc(run, method, input ?? {}, allow)
      if (!result.ok) throw new Error(`${result.code ?? "UNAVAILABLE"}: ${result.message ?? "refused"}`)
      return result.answer
    }
    for (const action of manifest.actions) {
      const tool = TOOL_OF_ACTION[action.id]!
      const expectedAction = fixture.expectedEffects[action.commit]!
      const actionCredits = creditsOf(action.commit)
      const ceiling = EXPECTED_CEILINGS[action.id]!
      for (const [position, limit] of [
        ["below", ceiling - 1],
        ["at", ceiling],
        ["above", ceiling + 1],
      ] as const) {
        provider.reset()
        const baselineState: Record<string, unknown> = structuredClone(provider.state)
        const caller = createCreditBudgetedCaller(callAsRpc, { limitCredits: limit })
        const budgetPreview = (await caller.call(action.preview, { account: "work", ...TAVILY_PLAN_INPUTS[action.preview] })) as Record<string, unknown>
        assert.equal((budgetPreview["cost"] as Record<string, unknown>)["limit"], ceiling, `${action.id} ${position} preview ceiling`)
        const budgetPlanId = budgetPreview["planId"] as string
        assert.equal(provider.attempts.length, 0)
        assert.deepEqual(provider.state, baselineState)
        if (position === "below") {
          const refusedBudget = await refusalCodeOf(() => caller.call(action.commit, { planId: budgetPlanId }))
          assert.equal(refusedBudget, "BUDGET_EXCEEDED", `${action.id} below ceiling refuses before dispatch`)
          assert.equal(caller.remainingCredits(), limit)
          assert.equal(provider.attempts.length, 0)
          assert.equal(provider.effects.length, 0)
          assert.deepEqual(provider.state, baselineState)
        } else {
          const committedBudget = (await caller.call(action.commit, { planId: budgetPlanId })) as Record<string, unknown>
          const output = committedBudget["output"] as Record<string, unknown>
          assert.deepEqual(output["result"], expectedAnswer(tool, (expectedAction.state.after as Record<string, unknown>)["input"] as Readonly<Record<string, unknown>>, actionCredits))
          assert.equal(provider.attempts.length, 1, `${action.id} ${position} one attempt`)
          assert.equal(provider.effects.length, 1, `${action.id} ${position} one effect`)
          assert.equal((output["usage"] as Record<string, unknown>)["credits"], actionCredits)
          assert.equal(caller.remainingCredits(), limit - actionCredits, `${action.id} ${position} reconciles simulated credits`)
          assert.deepEqual(provider.state, {
            accounts: {
              work: {
                ledger: [
                  expectedLedgerEntry(
                    "work",
                    tool,
                    expectedAction.target,
                    (expectedAction.state.after as Record<string, unknown>)["input"] as Readonly<Record<string, unknown>>,
                    actionCredits,
                  ),
                ],
              },
              personal: { ledger: [] },
            },
          })
        }
      }
    }

    // An ambiguous lost reply after the provider applied the effect retains the budget reservation and never retries.
    provider.reset()
    const ambiguousCaller = createCreditBudgetedCaller(callAsRpc, { limitCredits: 1 })
    const ambiguousPreview = (await ambiguousCaller.call("plan_search", { account: "work", ...TAVILY_PLAN_INPUTS["plan_search"] })) as Record<string, unknown>
    const ambiguousPlanId = ambiguousPreview["planId"] as string
    const workCallsBefore = totalCalls(workMcp)
    host.armFailure("work", "tavily_search")
    await assert.rejects(
      () => ambiguousCaller.call("commit_search", { planId: ambiguousPlanId }),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.match(error.message, /UNAVAILABLE|timed out/i)
        return true
      },
    )
    assert.equal(provider.attempts.length, 1, "the ambiguous call made one provider attempt")
    assert.equal(provider.effects.length, 1, "the ambiguous call recorded its applied effect once")
    assert.equal(totalCalls(workMcp), workCallsBefore + 1)
    assert.deepEqual(provider.state, {
      accounts: {
        work: {
          ledger: [
            expectedLedgerEntry(
              "work",
              "tavily_search",
              expected.target,
              vendorInput,
              credits,
            ),
          ],
        },
        personal: { ledger: [] },
      },
    })
    assert.equal(ambiguousCaller.remainingCredits(), 0, "an ambiguous outcome retains the reserved ceiling")
    const replayAmbiguous = await rpc(run, "commit_search", { planId: ambiguousPlanId }, allow)
    assert.equal(replayAmbiguous.ok, false, "the uncertain plan is consumed")
    assert.equal(replayAmbiguous.code, "PLAN_USED")
    assert.equal(provider.attempts.length, 1)
    assert.equal(provider.effects.length, 1)
    const secondPreview = (await ambiguousCaller.call("plan_search", { account: "work", query: "Another budget search", search_depth: "basic" })) as Record<string, unknown>
    const secondPlanId = secondPreview["planId"] as string
    const secondRefused = await refusalCodeOf(() => ambiguousCaller.call("commit_search", { planId: secondPlanId }))
    assert.equal(secondRefused, "BUDGET_EXCEEDED", "no second job is dispatched against the reserved budget")
    assert.equal(provider.attempts.length, 1)
    assert.equal(provider.effects.length, 1)
    assert.equal(ambiguousCaller.remainingCredits(), 0)
  } finally {
    await host.close()
  }
})

test("the packed host asks for every raw MCP route under ask-changes, counts declines separately and never saves approval", { timeout: 180_000 }, async () => {
  assert.ok(packed !== undefined)
  const host = await startFixtureHost(packed.pluginEntry, "ask-changes")
  const { run, provider, workMcp, personalMcp } = host
  try {
    for (const tool of TOOLS) {
      provider.reset()
      const rawId = `${serverName(manifest.plugin.name, "work")}_${tool}`
      const args = TAVILY_RAW_ARGUMENTS[tool]
      const credits = creditsOf(`mcp:${tool}`)
      const asked = new Set<string>()
      const callsBefore = totalCalls(workMcp)

      const rejectSession = await newSession(run, [])
      const rejecting = run.callTool(rawId, args, { sessionID: rejectSession, callID: `reject_${tool}` })
      const request = await waitForPermission(run, rejectSession, rawId, asked)
      assert.equal(request.metadata?.["required"], true, `${tool} requires a fresh answer`)
      await run.replyPermission(rejectSession, request.id, "reject")
      const rejected = await rejecting
      assert.equal(rejected.ok, false, `${tool} is refused when the person declines`)
      assert.equal(provider.attempts.length, 0, `${tool} declined makes no provider attempt`)
      assert.deepEqual(provider.effects, [], `${tool} declined records no effect`)
      assert.deepEqual(provider.state, createTavilyFixtureState(), `${tool} declined leaves state unchanged`)
      assert.equal(totalCalls(workMcp), callsBefore, `${tool} declined makes no loopback call`)

      const approveSession = await newSession(run, [])
      const approving = run.callTool(rawId, args, { sessionID: approveSession, callID: `approve_${tool}` })
      const approveRequest = await waitForPermission(run, approveSession, rawId, asked)
      assert.equal(approveRequest.metadata?.["required"], true, `${tool} approval requires a fresh answer`)
      await run.replyPermission(approveSession, approveRequest.id, "once")
      const approved = await approving
      assert.equal(approved.ok, true, `${tool}: ${approved.ok ? "" : approved.message}`)
      assert.deepEqual(approved.ok ? approved.output : undefined, expectedAnswer(tool, args, credits), `${tool} exact response`)
      const expected = fixture.expectedEffects[`mcp:${tool}`]!
      assert.equal(provider.attempts.length, 1, `${tool} approved makes one attempt`)
      assert.equal(provider.effects.length, 1, `${tool} approved records one effect`)
      assert.deepEqual(provider.state, {
        accounts: { work: { ledger: [expectedLedgerEntry("work", tool, expected.target, args, credits)] }, personal: { ledger: [] } },
      })
      assert.equal(totalCalls(workMcp), callsBefore + 1)
      assert.equal(totalCalls(personalMcp), 0)

      const second = run.callTool(rawId, args, { sessionID: approveSession, callID: `again_${tool}` })
      const secondRequest = await waitForPermission(run, approveSession, rawId, asked)
      assert.equal(secondRequest.metadata?.["required"], true, `${tool} asks freshly again`)
      await run.replyPermission(approveSession, secondRequest.id, "reject")
      const secondOutcome = await second
      assert.equal(secondOutcome.ok, false, `${tool} never replays a saved approval`)
      assert.equal(provider.attempts.length, 1, `${tool} second call makes no second attempt`)
      assert.equal(provider.effects.length, 1, `${tool} second call records no second effect`)
      assert.equal(totalCalls(workMcp), callsBefore + 1)
    }
  } finally {
    await host.close()
  }
})
