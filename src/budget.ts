/**
 * Opt-in caller-side credit budget enforcement for the plugin's plan and commit routes.
 *
 * This module is not wired into the plugin's default setup and has no default cap: a caller or host that wants a local
 * restriction supplies the configured credit limit when creating the budgeted caller. The wrapper records the actual
 * plan answer it received through itself, refuses a preview whose contract cost has no verifiable numeric credit
 * ceiling, and checks the recorded ceiling against its remaining simulated credits at the dispatch boundary before the
 * inner commit call. Remaining simulated credits are local caller accounting, never the provider account balance.
 */
import { refusal, RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "./manifest.ts"

type Call = (method: string, input?: Readonly<Record<string, unknown>>) => Promise<unknown>

/** The explicit configured credit restriction, and any credits already used before this caller starts. */
interface CreditBudgetOptions {
  /** The configured total credit limit; there is no default cap. */
  readonly limitCredits: number
  /** Credits already consumed before this caller starts; default zero. */
  readonly usedCredits?: number
}

interface PlanBound {
  readonly ceiling?: number
  readonly problem?: string
}

/** The caller-side integration returned for one configured credit restriction. */
interface BudgetedCaller {
  /** Invoke the wrapped method; plan answers are recorded and commits are checked before dispatch. */
  call(method: string, input?: Readonly<Record<string, unknown>>): Promise<unknown>
  /** Remaining local simulated credits, never the provider account balance. */
  remainingCredits(): number
}

const PLAN_ROUTES = new Set(manifest.actions.map((action) => action.preview))
const COMMIT_ROUTES = new Set(manifest.actions.map((action) => action.commit))
const READ_ROUTES = new Set(
  Object.entries(manifest.methods)
    .filter(([name, row]) => !name.startsWith("mcp:") && row.class === "read" && row.plans !== true)
    .map(([name]) => name),
)
const PRE_DISPATCH_REFUSALS = new Set(["PERMISSION_DENIED", "PLAN_INVALID", "GRANT_INVALID", "INPUT_INVALID"])

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

const invalidOptions = (what: string): Error =>
  new Error(`OPTIONS_INVALID: ${what}. Next step: pass an explicit non-negative whole-number limitCredits when creating the budgeted caller; there is no default cap.`)

const budgetRefusal = (what: string, next: string): RegisterError => new RegisterError(refusal("BUDGET_EXCEEDED", what, next))

/** Read the contract plan's exact numeric credit ceiling, or the reason it is unverifiable. */
function creditBoundOf(answer: unknown): { readonly planId?: string; readonly bound: PlanBound } {
  if (!isRecord(answer)) return { bound: { problem: "the plan answer is not an object" } }
  const planId = typeof answer["planId"] === "string" && answer["planId"] !== "" ? answer["planId"] : undefined
  if (planId === undefined) return { bound: { problem: "the plan answer carries no planId" } }
  const cost = answer["cost"]
  if (!isRecord(cost)) return { planId, bound: { problem: "the previewed cost is missing or not an object" } }
  if (cost["kind"] !== "unknown") return { planId, bound: { problem: "the previewed cost is not the contract's unknown-price shape" } }
  if (cost["unit"] !== "credits") return { planId, bound: { problem: "the previewed cost is not in credits" } }
  const limit = cost["limit"]
  if (typeof limit !== "number" || !Number.isFinite(limit) || !Number.isSafeInteger(limit) || limit < 0) {
    return { planId, bound: { problem: "the previewed cost has no numeric credit ceiling" } }
  }
  return { planId, bound: { ceiling: limit } }
}

/** The provider-reported whole-number usage credits in a commit answer, when present and usable. */
function reportedCreditsOf(answer: unknown): number | undefined {
  if (!isRecord(answer)) return undefined
  const output = isRecord(answer["output"]) ? answer["output"] : answer
  const usage = output["usage"]
  if (!isRecord(usage)) return undefined
  const credits = usage["credits"]
  return typeof credits === "number" && Number.isSafeInteger(credits) && credits >= 0 ? credits : undefined
}

/** The contract refusal code an error carries, if any. */
function refusalCodeOf(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined
  const held = (error as { readonly refusal?: { readonly code?: unknown } }).refusal
  if (typeof held?.code === "string") return held.code
  return /^([A-Z][A-Z0-9_]+):/.exec(error.message)?.[1]
}

/**
 * Wrap one caller/host call function with an explicit configured credit restriction and no default cap.
 *
 * Plans are recorded only from actual answers returned through this wrapper. A commit is refused before dispatch when
 * its plan was not previewed through this wrapper, its cost has no verifiable numeric credit ceiling, or its ceiling
 * exceeds the remaining simulated credits. A successful commit reconciles the recorded provider-reported credits when
 * usable, preserving any overspend as a negative remaining balance until later settlements reconcile it; an uncertain or
 * unconfirmed dispatch keeps the full ceiling consumed. Only the manifest's exact supported read, plan and commit route
 * names are allowed, so prefixed or unknown names, direct raw tools and `plan_unknown` are refused while the restriction
 * is active.
 */
export function createCreditBudgetedCaller(call: Call, options: CreditBudgetOptions): BudgetedCaller {
  if (typeof call !== "function") throw invalidOptions("the budgeted caller needs a call function")
  if (!isRecord(options)) throw invalidOptions("the budgeted caller needs a configured limitCredits")
  const limit = options.limitCredits
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 0) {
    throw invalidOptions("limitCredits must be a non-negative whole number")
  }
  const used = options.usedCredits ?? 0
  if (typeof used !== "number" || !Number.isSafeInteger(used) || used < 0 || used > limit) {
    throw invalidOptions("usedCredits must be a non-negative whole number not over limitCredits")
  }
  let remaining = limit - used
  const plans = new Map<string, PlanBound>()

  return {
    remainingCredits(): number {
      return remaining
    },
    async call(method: string, input: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
      if (PLAN_ROUTES.has(method)) {
        const answer = await call(method, input)
        const checked = creditBoundOf(answer)
        if (checked.planId !== undefined) plans.set(checked.planId, checked.bound)
        return answer
      }
      if (COMMIT_ROUTES.has(method)) {
        const planId = typeof input["planId"] === "string" ? input["planId"] : ""
        if (planId === "") {
          throw budgetRefusal(
            "the commit carries no planId to check against the configured credit budget",
            "Preview through this budgeted caller, then commit the planId it answered.",
          )
        }
        const bound = plans.get(planId)
        if (bound === undefined) {
          throw budgetRefusal(
            "the plan was not previewed through this budgeted caller, so its credit ceiling cannot be verified before dispatch",
            "Preview the call through this budgeted caller before commit; do not bypass the configured credit restriction.",
          )
        }
        if (bound.ceiling === undefined) {
          throw budgetRefusal(
            `the previewed cost is unverifiable: ${bound.problem ?? "no numeric credit ceiling"}`,
            "Use a preview with the contract's unknown-price credit cost and a numeric limit, or remove the configured restriction.",
          )
        }
        if (bound.ceiling > remaining) {
          throw budgetRefusal(
            `the previewed ceiling of ${bound.ceiling} credits exceeds the remaining simulated credit budget of ${remaining}`,
            "Choose a cheaper call or raise the caller's configured credit limit; no provider call was dispatched.",
          )
        }
        const ceiling = bound.ceiling
        plans.delete(planId)
        remaining -= ceiling
        try {
          const answer = await call(method, input)
          const actual = reportedCreditsOf(answer)
          if (actual === undefined) return answer
          if (actual <= ceiling) remaining += ceiling - actual
          else remaining -= actual - ceiling
          return answer
        } catch (error) {
          const code = refusalCodeOf(error)
          if (code !== undefined && PRE_DISPATCH_REFUSALS.has(code)) remaining += ceiling
          throw error
        }
      }
      if (READ_ROUTES.has(method)) return call(method, input)
      throw budgetRefusal(
        `the method ${method} is not one of the exact supported read, plan or commit routes for this configured credit restriction`,
        "Call only the manifest's status, accounts_list, probe, or a preview and its commit through this budgeted caller; do not use prefixed, raw or unknown route names.",
      )
    },
  }
}
