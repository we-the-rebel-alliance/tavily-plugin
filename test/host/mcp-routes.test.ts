/**
 * The real embedded OpenCode 2.6.7 host: the plugin registers its alias MCP servers, a counted loopback MCP fixture
 * answers discovery, and the host's own Tool service invokes the raw MCP tools under each access level. Known and newly
 * advertised unknown tools are both exercised. The fixture is loopback only and spends nothing.
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { activate, call } from "../support/host.ts"
import { startLoopbackMcp } from "../support/loopback-mcp.ts"

const REPOSITORY = fileURLToPath(new URL("../..", import.meta.url))
const PACKAGE_VERSION = (JSON.parse(readFileSync(join(REPOSITORY, "package.json"), "utf8")) as { readonly version: string }).version
const ACCESS_LEVELS = ["all", "ask-changes", "read-only"] as const
const RAW_TOOLS = ["tavily_search", "tavily_new_tool"] as const
const INPUTS: Readonly<Record<(typeof RAW_TOOLS)[number], Readonly<Record<string, unknown>>>> = {
  tavily_search: { query: "synthetic loopback query" },
  tavily_new_tool: { value: "synthetic unknown tool input" },
}

/** Wait, with a bound, for a held permission request on one action. */
async function waitForPermission(
  run: Awaited<ReturnType<typeof activate>>,
  sessionID: string,
  action: string,
): Promise<{ readonly id: string; readonly action: string; readonly resources: readonly string[]; readonly metadata?: Readonly<Record<string, unknown>> }> {
  const deadline = Date.now() + 10_000
  for (;;) {
    const requests = await run.permissionRequests(sessionID)
    const found = requests.find((request) => request.action === action)
    if (found !== undefined) return found
    if (Date.now() >= deadline) throw new Error(`the host held no permission request for ${action}; saw ${JSON.stringify(requests)}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

/** Wait, with a bound, for the real host to list a raw MCP tool from the loopback fixture. */
async function waitForTool(run: Awaited<ReturnType<typeof activate>>, id: string): Promise<void> {
  const deadline = Date.now() + 10_000
  for (;;) {
    const tools = await run.listTools()
    if (tools.some((tool) => tool.id === id)) return
    if (Date.now() >= deadline) throw new Error(`the host listed no tool ${id}; saw ${tools.map((tool) => tool.id).join(", ")}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

/** Exercise the real host route for one access level and origin (current source or exact packed tarball). */
async function exerciseAccess(
  origin: string,
  access: (typeof ACCESS_LEVELS)[number],
  options: { readonly pluginEntry?: string; readonly expectedVersion: string },
): Promise<void> {
  const mcp = await startLoopbackMcp()
  const run = await activate(
    { accounts: { work: {}, personal: {} }, access },
    {
      ...(options.pluginEntry === undefined ? {} : { pluginEntry: options.pluginEntry }),
      rewriteServer: (_name, config) => ({ ...config, url: mcp.url, oauth: false, protocol: "legacy" }),
    },
  )
  try {
    const status = (await call(run, "status", {})) as { readonly version?: unknown }
    assert.equal(status.version, options.expectedVersion, `${origin} ${access} reports the package version`)
    const rawIds = RAW_TOOLS.map((tool) => `tavily-work_${tool}`)
    for (const id of rawIds) await waitForTool(run, id)
    const session = await run.host.sessions.create({ location: { directory: run.directory }, agent: "build", permissions: [] })

    for (const tool of RAW_TOOLS) {
      const id = `tavily-work_${tool}`
      const input = INPUTS[tool]
      const before = mcp.toolCalls()[tool] ?? 0
      if (access === "all") {
        const outcome = await run.callTool(id, input, { sessionID: session.id, callID: `call_${access}_${tool}` })
        assert.equal(outcome.ok, true, `${origin} ${access} ${tool}: ${outcome.ok ? "" : outcome.message}`)
        assert.deepEqual(outcome.ok ? outcome.output : undefined, { synthetic: tool, arguments: input })
        assert.equal(mcp.toolCalls()[tool] ?? 0, before + 1, `${origin} ${access} ${tool} makes one counted loopback MCP call`)
        assert.deepEqual(await run.permissionRequests(session.id), [], `${origin} ${access} ${tool} asks nothing under all`)
      } else if (access === "read-only") {
        const outcome = await run.callTool(id, input, { sessionID: session.id, callID: `call_${access}_${tool}` })
        assert.equal(outcome.ok, false, `${origin} ${access} ${tool} is refused`)
        assert.match(outcome.ok ? "" : outcome.message, /denied|refus/i, `${origin} ${access} ${tool} names the refusal`)
        assert.equal(mcp.toolCalls()[tool] ?? 0, before, `${origin} ${access} ${tool} sends no loopback MCP call`)
        assert.deepEqual(await run.permissionRequests(session.id), [], `${origin} ${access} ${tool} asks nothing under read-only`)
      } else {
        const action = id
        const rejecting = run.callTool(id, input, { sessionID: session.id, callID: `call_${access}_${tool}_reject` })
        const request = await waitForPermission(run, session.id, action)
        assert.equal(request.action, action, `${origin} ${access} ${tool} asks on its registered raw action`)
        assert.deepEqual(request.resources, ["*"], `${origin} ${access} ${tool} asks for the wildcard resource`)
        assert.equal(request.metadata?.["required"], true, `${origin} ${access} ${tool} requires a fresh answer`)
        if (tool === "tavily_search") assert.equal(request.metadata?.["cost"], "price unknown", "a reviewed spend row reports its unknown price")
        assert.equal(mcp.toolCalls()[tool] ?? 0, before, `${origin} ${access} ${tool} makes no call while the ask is pending`)
        await run.replyPermission(session.id, request.id, "reject")
        const rejected = await rejecting
        assert.equal(rejected.ok, false, `${origin} ${access} ${tool} is refused when the person rejects`)
        assert.equal(mcp.toolCalls()[tool] ?? 0, before, `${origin} ${access} ${tool} makes no call after a rejected ask`)

        const approving = run.callTool(id, input, { sessionID: session.id, callID: `call_${access}_${tool}_once` })
        const second = await waitForPermission(run, session.id, action)
        assert.equal(second.metadata?.["required"], true, `${origin} ${access} ${tool} asks freshly again`)
        await run.replyPermission(session.id, second.id, "once")
        const approved = await approving
        assert.equal(approved.ok, true, `${origin} ${access} ${tool}: ${approved.ok ? "" : approved.message}`)
        assert.deepEqual(approved.ok ? approved.output : undefined, { synthetic: tool, arguments: input })
        assert.equal(mcp.toolCalls()[tool] ?? 0, before + 1, `${origin} ${access} ${tool} makes exactly one loopback call after approval`)
        assert.deepEqual(await run.permissionRequests(session.id), [], `${origin} ${access} ${tool} has no held ask after approval`)
      }
    }
  } finally {
    await run.close()
    await mcp.close()
  }
}

/** Extract the exact packed tarball into a temp directory and return its dist entry and version. */
function packedPlugin(): { readonly pluginEntry: string; readonly expectedVersion: string; readonly cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "tavily-packed-host-"))
  try {
    const output = execFileSync("npm", ["pack", "--json", "--pack-destination", root], { cwd: REPOSITORY, encoding: "utf8" })
    const [packed] = JSON.parse(output) as readonly { readonly filename: string; readonly version: string }[]
    assert.ok(packed !== undefined, "npm pack answers one tarball")
    assert.equal(packed.version, PACKAGE_VERSION, "the packed tarball is the current package version")
    execFileSync("tar", ["-xzf", join(root, packed.filename), "-C", root], { stdio: "pipe" })
    symlinkSync(join(REPOSITORY, "node_modules"), join(root, "node_modules"), "dir")
    const manifest = JSON.parse(readFileSync(join(root, "package", "package.json"), "utf8")) as { readonly version: string }
    assert.equal(manifest.version, PACKAGE_VERSION)
    return {
      pluginEntry: join(root, "package", "dist", "index.js"),
      expectedVersion: manifest.version,
      cleanup: () => rmSync(root, { recursive: true, force: true }),
    }
  } catch (error) {
    rmSync(root, { recursive: true, force: true })
    throw error
  }
}

for (const access of ACCESS_LEVELS) {
  test(`the current source dist enforces ${access} on known and newly advertised unknown MCP tools in the real embedded SDK 2.6.7 host`, async () => {
    await exerciseAccess("current source", access, { expectedVersion: PACKAGE_VERSION })
  })
}

test("the exact packed tarball version enforces all, ask-changes and read-only on known and newly advertised unknown MCP tools in the real embedded SDK 2.6.7 host", async () => {
  const packed = packedPlugin()
  try {
    for (const access of ACCESS_LEVELS) {
      await exerciseAccess(`packed ${packed.expectedVersion}`, access, { pluginEntry: packed.pluginEntry, expectedVersion: packed.expectedVersion })
    }
  } finally {
    packed.cleanup()
  }
})
