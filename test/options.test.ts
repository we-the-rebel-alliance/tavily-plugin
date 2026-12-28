import assert from "node:assert/strict"
import { test } from "node:test"
import { DEFAULT_EXECUTION_TIMEOUT_MS, MAX_EXECUTION_TIMEOUT_MS, MIN_EXECUTION_TIMEOUT_MS, pluginOptions } from "../src/options.ts"

test("the defaults are the manifest's: web search on and fifteen minutes", () => {
  assert.deepEqual(pluginOptions({}), { websearch: true, executionTimeoutMs: DEFAULT_EXECUTION_TIMEOUT_MS })
})

test("the contract's options pass through untouched", () => {
  assert.deepEqual(pluginOptions({ access: "read-only", accounts: { work: {} }, allowUntestedHost: true }), {
    websearch: true,
    executionTimeoutMs: DEFAULT_EXECUTION_TIMEOUT_MS,
  })
})

test("both plugin options are read", () => {
  assert.deepEqual(pluginOptions({ websearch: false, executionTimeoutMs: MIN_EXECUTION_TIMEOUT_MS }), {
    websearch: false,
    executionTimeoutMs: MIN_EXECUTION_TIMEOUT_MS,
  })
  assert.equal(pluginOptions({ executionTimeoutMs: MAX_EXECUTION_TIMEOUT_MS }).executionTimeoutMs, MAX_EXECUTION_TIMEOUT_MS)
})

test("a bad timeout is refused in the contract's one form", () => {
  for (const value of [MIN_EXECUTION_TIMEOUT_MS - 1, MAX_EXECUTION_TIMEOUT_MS + 1, 1.5, "900000", null]) {
    assert.throws(
      () => pluginOptions({ executionTimeoutMs: value }),
      (error: unknown) => error instanceof Error && error.message.startsWith("OPTIONS_INVALID: ") && error.message.includes("Next step: "),
      String(value),
    )
  }
})

test("a bad web search value is refused", () => {
  assert.throws(
    () => pluginOptions({ websearch: "yes" }),
    (error: unknown) => error instanceof Error && error.message.startsWith("OPTIONS_INVALID: "),
  )
})

test("an option the manifest does not declare is refused, never ignored", () => {
  assert.throws(
    () => pluginOptions({ allowEveryTool: true }),
    (error: unknown) => error instanceof Error && error.message.startsWith("OPTIONS_INVALID: ") && error.message.includes("allowEveryTool"),
  )
})

test("oauth accepts hosted redirectUri with callbackPort and loopback redirectUri without callbackPort", () => {
  assert.deepEqual(
    pluginOptions({ oauth: { redirectUri: "https://vm.example.test/oauth/callback", callbackPort: 8765 } }),
    {
      websearch: true,
      executionTimeoutMs: DEFAULT_EXECUTION_TIMEOUT_MS,
      oauth: { redirectUri: "https://vm.example.test/oauth/callback", callbackPort: 8765 },
    },
  )
  assert.deepEqual(
    pluginOptions({ oauth: { redirectUri: "http://127.0.0.1:9000/callback" } }),
    {
      websearch: true,
      executionTimeoutMs: DEFAULT_EXECUTION_TIMEOUT_MS,
      oauth: { redirectUri: "http://127.0.0.1:9000/callback" },
    },
  )
})

test("invalid oauth options are refused with OPTIONS_INVALID", () => {
  for (const oauth of [
    "https://vm.example.test/cb",
    { redirectUri: "https://vm.example.test/cb" },
    { callbackPort: 8765 },
    { redirectUri: "http://127.0.0.1:8765/cb", callbackPort: 8765 },
    { redirectUri: "http://remote.example.test:8765/cb" },
    { redirectUri: "http://127.0.0.1/cb" },
    { redirectUri: "https://user:secret@vm.example.test/cb", callbackPort: 8765 },
    { redirectUri: "https://vm.example.test/cb?x=1", callbackPort: 8765 },
    { redirect_uri: "https://vm.example.test/cb" },
  ]) {
    assert.throws(
      () => pluginOptions({ oauth }),
      (error: unknown) => error instanceof Error && error.message.startsWith("OPTIONS_INVALID: ") && error.message.includes("Next step: "),
      JSON.stringify(oauth),
    )
  }
})
