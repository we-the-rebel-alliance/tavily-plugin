/**
 * The account events of contract §19: `status` gives every status list to the one recorder, so an account whose state
 * changes writes its one event and a repeated state writes nothing.
 *
 * The recorder is the contract's own, with an explicit temporary log: no test reads or writes the machine's log.
 */
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { createAccountTelemetry } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { ServerEntry } from "../src/provider/client.ts"
import { manifest, version } from "../src/manifest.ts"
import { run, runtimeFor } from "./support/runtime.ts"

/** One line of the plugin's event log, as much as the account tests read. */
interface EventLine {
  readonly type: string
  readonly data: Readonly<Record<string, unknown>>
  readonly traceparent?: string
}

/** The trace the test call carries, from `test/support/runtime.ts`. */
const CALL_TRACE = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"

/** The events the recorder appended to `path`. */
function eventsAt(path: string): EventLine[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as EventLine)
}

/** The `[type, account, state]` of each line, the three values the account checks assert. */
function statesAt(path: string): [string, unknown, unknown][] {
  return eventsAt(path).map((event) => [event.type, event.data.account, event.data.state])
}

/** A runtime whose recorder writes to `path`, with a server list the test can change between statuses. */
function runtimeAt(path: string, servers: { current: readonly ServerEntry[] }) {
  const accountEvents = createAccountTelemetry(manifest, { version, path })
  return runtimeFor({ accountEvents, mcp: { list: async () => ({ data: servers.current }) } })
}

const CONNECTED: readonly ServerEntry[] = [
  { name: "tavily-work", status: { status: "connected" } },
  { name: "tavily-personal", status: { status: "connected" } },
]

test("a status writes each account's sign-in state once, and an unchanged status writes none", async () => {
  const directory = mkdtempSync(join(tmpdir(), "tavily-events-"))
  const path = join(directory, "events.jsonl")
  try {
    const runtime = runtimeAt(path, {
      current: [
        { name: "tavily-work", status: { status: "connected" } },
        { name: "tavily-personal", status: { status: "needs_auth" } },
      ],
    })
    await run(runtime, "status", {})
    assert.deepEqual(statesAt(path), [
      ["account.signed_in@1", "work", "ready"],
      ["account.needs_sign_in@1", "personal", "needs_sign_in"],
    ])
    for (const event of eventsAt(path))
      assert.equal(event.traceparent, CALL_TRACE, `${event.type} does not continue the status call's trace`)

    await run(runtime, "status", {})
    assert.equal(eventsAt(path).length, 2, "a repeated state writes no second event")
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("a status that changes an account writes its one event", async () => {
  const directory = mkdtempSync(join(tmpdir(), "tavily-events-"))
  const path = join(directory, "events.jsonl")
  try {
    const servers = { current: CONNECTED }
    const runtime = runtimeAt(path, servers)
    await run(runtime, "status", {})
    await run(runtime, "status", {})
    assert.deepEqual(statesAt(path), [
      ["account.signed_in@1", "work", "ready"],
      ["account.signed_in@1", "personal", "ready"],
    ])

    servers.current = [
      { name: "tavily-work", status: { status: "needs_auth", error: "no token" } },
      { name: "tavily-personal", status: { status: "connected" } },
    ]
    await run(runtime, "status", {})
    assert.deepEqual(statesAt(path).slice(2), [["account.signed_out@1", "work", "needs_sign_in"]])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
