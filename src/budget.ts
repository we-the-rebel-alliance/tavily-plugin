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

interface RecordedPlan extends PlanBound {
  readonly commit: string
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
const COMMIT_BY_PLAN = new Map(manifest.actions.map((action) => [action.preview, action.commit]))
const READ_ROUTES = new Set(
  Object.entries(manifest.methods)
    .filter(([name, row]) => !name.startsWith("mcp:") && row.class === "read" && row.plans !== true)
    .map(([name]) => name),
)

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

/**
 * Wrap one caller/host call function with an explicit configured credit restriction and no default cap.
 *
 * Plans are recorded only from actual answers returned through this wrapper. A commit is refused before dispatch when
 * its plan was not previewed through this wrapper, its cost has no verifiable numeric credit ceiling, or its ceiling
 * exceeds the remaining simulated credits. Commit input is read once as exactly `{ planId }`, the plan's recorded commit
 * method must match the called commit method, and dispatch receives a fresh frozen `{ planId }` so caller mutation of
 * its original object cannot switch the verified plan after the check. A successful commit reconciles the recorded
 * provider-reported credits when
 * usable, preserving any overspend as a negative remaining balance until later settlements reconcile it; an uncertain or
 * unconfirmed dispatch keeps the full ceiling consumed. No thrown failure refunds the reservation: the public call
 * surface exposes no authoritative locally produced pre-dispatch proof, so message prefixes, untyped refusal codes,
 * provider-shaped errors and even a local decline keep the ceiling reserved conservatively. Only the manifest's exact
 * supported read, plan and commit route names are allowed, so prefixed or unknown names, direct raw tools and
 * `plan_unknown` are refused while the restriction is active.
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
  const plans = new Map<string, RecordedPlan>()

  return {
    remainingCredits(): number {
      return remaining
    },
    async call(method: string, input: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
      if (PLAN_ROUTES.has(method)) {
        const answer = await call(method, input)
        const checked = creditBoundOf(answer)
        const commitMethod = COMMIT_BY_PLAN.get(method)
        if (checked.planId !== undefined && commitMethod !== undefined) {
          plans.set(checked.planId, { ...checked.bound, commit: commitMethod })
        }
        return answer
      }
      if (COMMIT_ROUTES.has(method)) {
        if (!isRecord(input)) {
          throw budgetRefusal(
            "the commit input is not an object carrying only a planId",
            "Pass exactly { planId } for the previewed plan through this budgeted caller.",
          )
        }
        const keys = Reflect.ownKeys(input)
        if (keys.length !== 1 || keys[0] !== "planId") {
          throw budgetRefusal(
            `the commit input must carry only an own string planId field, not ${keys.length === 0 ? "an empty object" : keys.filter((key) => key !== "planId").map(String).join(", ") || "extra fields"}`,
            "Pass exactly { planId } for the previewed plan; invalid extra commit fields are refused before dispatch.",
          )
        }
        const candidate = input["planId"] as unknown
        if (typeof candidate !== "string" || candidate === "" || candidate.trim() !== candidate) {
          throw budgetRefusal(
            "the commit planId is not a usable non-empty string",
            "Preview through this budgeted caller, then commit exactly the planId it answered.",
          )
        }
        const planId = candidate
        const bound = plans.get(planId)
        if (bound === undefined) {
          throw budgetRefusal(
            "the plan was not previewed through this budgeted caller, so its credit ceiling cannot be verified before dispatch",
            "Preview the call through this budgeted caller before commit; do not bypass the configured credit restriction.",
          )
        }
        if (bound.commit !== method) {
          throw budgetRefusal(
            `the commit method ${method} does not match the preview method recorded for ${planId}, which commits with ${bound.commit}`,
            "Commit the planId through the commit method its preview named; do not use another action's commit route.",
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
        const verifiedInput = Object.freeze({ planId })
        const answer = await call(method, verifiedInput)
        const actual = reportedCreditsOf(answer)
        if (actual === undefined) return answer
        if (actual <= ceiling) remaining += ceiling - actual
        else remaining -= actual - ceiling
        return answer
      }
      if (READ_ROUTES.has(method)) return call(method, input)
      throw budgetRefusal(
        `the method ${method} is not one of the exact supported read, plan or commit routes for this configured credit restriction`,
        "Call only the manifest's status, accounts_list, probe, or a preview and its commit through this budgeted caller; do not use prefixed, raw or unknown route names.",
      )
    },
  }
}
