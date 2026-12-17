/**
 * `accounts_list`: every configured Tavily account alias, in the options' order, without mutating active credentials.
 */
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { refusal, RegisterError, type MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { accountInfos } from "../provider/client.ts"
import type { HandlerRuntime } from "./index.ts"
import { EMPTY } from "./shared.ts"

/** Strict answer schema for `accounts_list`. */
export const ACCOUNTS_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    accounts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          account: { type: "string", minLength: 1 },
          server: { type: "string", minLength: 1 },
          integrationID: { type: "string", minLength: 1 },
          credentialID: { type: "string", minLength: 1 },
          label: { type: "string", minLength: 1 },
          active: { type: "boolean" },
        },
        required: ["account", "server", "label", "active"],
        additionalProperties: false,
      },
    },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["accounts", "trust"],
  additionalProperties: false,
}

/** `accounts_list`: list every configured alias with its server, non-secret label and active state. */
export function accountsHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description: "List every configured Tavily account alias with its server, non-secret label and whether its sign-in is active.",
    input: EMPTY,
    output: ACCOUNTS_SCHEMA,
    async run(input) {
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        throw new RegisterError(refusal("INPUT_INVALID", "accounts_list input must be an object", "Pass an empty object {}."))
      }
      const extra = Object.keys(input)
      if (extra.length > 0) {
        throw new RegisterError(refusal("INPUT_INVALID", `accounts_list takes no input fields; remove ${extra.join(", ")}`, "Pass an empty object {}."))
      }
      const plan = accountsOf(runtime.manifest, runtime.options)
      const aliases = plan.ok ? plan.value.accounts.map((profile) => profile.alias) : []
      const accounts = await accountInfos(
        runtime.mcp,
        runtime.manifest.plugin.name,
        runtime.manifest.plugin.title,
        aliases,
        runtime.integration?.connection,
      )
      return { accounts, trust: TRUST }
    },
  }
}
