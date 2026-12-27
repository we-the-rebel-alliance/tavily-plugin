/**
 * The plugin's one entry: `Plugin.define({ id, setup })`, the host gate, the accounts, the skills, the web search
 * default, and one `register` call.
 *
 * `register` wires every door from `handlers`, resolves accounts, generates the access rules and builds the bus writer.
 * This file never calls `ctx.tool` or `ctx.rpc`; it only installs the raw-write permission hook.
 */
import { Plugin } from "@opencode/plugin"
import { accountsOf, createAccountTelemetry } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, createMcpActionAllowance, register } from "@we-the-rebel-alliance/plugin-contract/register"
import { registerMcpAccounts } from "./accounts.ts"
import { grantWiringFor } from "./grant.ts"
import { handlersFor } from "./handlers/index.ts"
import { manifest, packageName, version } from "./manifest.ts"
import { pluginOptions } from "./options.ts"
import { mcpRoutesFor } from "./mcp-routes.ts"
import { readSkills, registerSkills } from "./skills.ts"
import { applyWebsearchDefault } from "./websearch.ts"

/** Dispose every registration in the order it was added; a failed dispose never hides the others. */
async function disposeAll(stops: readonly (() => Promise<void>)[]): Promise<void> {
  for (const stop of stops) await stop().catch(() => undefined)
}

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(context) {
    assertHost(context, manifest)
    const options = context.options ?? {}
    const settings = pluginOptions(options)
    // Check every skill before anything registers, so a malformed file fails setup with one clear error.
    const skills = readSkills()

    // The vendor's MCP server holds the credentials: one server per alias, named tavily or tavily-<alias>.
    const accounts = await registerMcpAccounts(context, manifest, options, settings)

    // One account recorder for the plugin's life: every status list gives it its accounts' states.
    const accountEvents = createAccountTelemetry(manifest, { version })
    const plan = accountsOf(manifest, options)
    const aliases = plan.ok ? plan.value.accounts.map((account) => account.alias) : []
    const mcpAllowance = createMcpActionAllowance({ plugin: manifest.plugin.name, aliases, manifest, routes: mcpRoutesFor(aliases) })

    const handlers = handlersFor({
      manifest,
      version,
      hostVersion: context.app.version,
      options,
      mcp: context.mcp,
      tool: context.tool,
      mcpAllowance,
      integration: context.integration,
      accountProblems: accounts.problems,
      accountEvents,
    })
    const grant = grantWiringFor(context, packageName)
    const registration = await register(context, manifest, handlers, {
      // A commit that carries a host-signed grant is verified here; a commit from a person's ask needs no key.
      ...(grant === undefined ? {} : { grant }),
      telemetry: { version },
      mcpGuard: mcpAllowance,
    })

    const stops: (() => Promise<void>)[] = [() => accounts.dispose(), () => registration.dispose()]
    try {
      const skillsRegistration = await registerSkills(context, skills)
      stops.push(() => skillsRegistration.dispose())
      const websearch = applyWebsearchDefault(context.websearch, settings.websearch)
      if (websearch !== undefined) {
        const websearchRegistration = await websearch
        stops.push(() => websearchRegistration.dispose())
      }
    } catch (error) {
      await disposeAll(stops)
      throw error
    }
    return () => disposeAll(stops)
  },
})
