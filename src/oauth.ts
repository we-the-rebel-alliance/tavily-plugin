/**
 * Optional OAuth redirect overrides for remote or hosted OpenCode instances.
 *
 * `options.oauth` sets the default redirect for every alias, and `options.accounts.<alias>.oauth` overrides it for one
 * alias. Each configured value is forwarded to `Mcp.RemoteConfig.oauth` as `redirect_uri` and `callback_port`. When
 * neither is set, `oauth` stays `{}` so loopback discovery keeps working.
 */

/** Hosts that may be reached over plain http, because they are this machine. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"])

/** The keys `oauth` may carry. */
const OAUTH_KEYS: ReadonlySet<string> = new Set(["redirectUri", "callbackPort"])

/** Validated OAuth redirect overrides for one server registration. */
export interface OAuthOverrides {
  readonly redirectUri?: string
  readonly callbackPort?: number
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

const isPort = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65_535

/** A refusal in the contract's form; setup throws it, so a bad option registers no server. */
function invalid(where: string, detail: string, next: string): Error {
  return new Error(`OPTIONS_INVALID: ${where} ${detail}. Next step: ${next}`)
}

function redirectProblem(value: string): string | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return "must be a valid URL"
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "must use https: or http:"
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    return "must use localhost, 127.0.0.1 or [::1] with http:"
  }
  if (url.protocol === "http:" && url.port === "") return "must include an explicit port with http:"
  if (url.username !== "" || url.password !== "") return "must not include credentials"
  if (value.includes("?") || value.includes("#")) return "must not include a query or fragment"
  return undefined
}

function checkMergedOAuth(redirectUri: string | undefined, callbackPort: number | undefined, where: string): void {
  if (redirectUri === undefined) {
    if (callbackPort !== undefined) {
      throw invalid(`${where}.callbackPort`, "requires redirectUri", "Set redirectUri alongside callbackPort, or remove callbackPort.")
    }
    return
  }
  const hosted = new URL(redirectUri).protocol === "https:"
  if (hosted && callbackPort === undefined) {
    throw invalid(`${where}.callbackPort`, "must be set with an https: redirectUri", "Set callbackPort to the local port your proxy forwards the redirect to.")
  }
  if (!hosted && callbackPort !== undefined) {
    throw invalid(`${where}.callbackPort`, "applies only to an https: redirectUri", "Remove callbackPort: a loopback redirect already names its port.")
  }
}

/** Validate one `oauth` block from `options.oauth` or `options.accounts.<alias>.oauth`. */
export function parseOAuthOverrides(raw: unknown, where: string, checkConsistency: boolean): OAuthOverrides | undefined {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) {
    throw invalid(where, "is not an object", `Set ${where} to an object such as { "redirectUri": "https://host/callback", "callbackPort": 8765 }.`)
  }
  for (const key of Object.keys(raw)) {
    if (!OAUTH_KEYS.has(key)) {
      throw invalid(`${where}.${key}`, "is not an oauth option", "Remove it. Supported keys are redirectUri and callbackPort.")
    }
  }
  let redirectUri: string | undefined
  if (raw.redirectUri !== undefined) {
    if (typeof raw.redirectUri !== "string") {
      throw invalid(`${where}.redirectUri`, "must be a string", "Set redirectUri to a valid https: or loopback http: URL.")
    }
    const trimmed = raw.redirectUri.trim()
    const problem = redirectProblem(trimmed)
    if (problem !== undefined) {
      throw invalid(`${where}.redirectUri`, problem, "Use an https: redirect URL with callbackPort, or a loopback http: URL with a port.")
    }
    redirectUri = trimmed
  }
  let callbackPort: number | undefined
  if (raw.callbackPort !== undefined) {
    if (!isPort(raw.callbackPort)) {
      throw invalid(`${where}.callbackPort`, "must be a whole number from 1 to 65535", "Set callbackPort to the local port that receives the forwarded callback.")
    }
    callbackPort = raw.callbackPort
  }
  if (checkConsistency) checkMergedOAuth(redirectUri, callbackPort, where)
  if (redirectUri === undefined && callbackPort === undefined) return undefined
  return {
    ...(redirectUri === undefined ? {} : { redirectUri }),
    ...(callbackPort === undefined ? {} : { callbackPort }),
  }
}

/** Merge top-level and per-alias OAuth overrides, checking the resulting redirect/port pair. */
export function mergeOAuthOverrides(
  globalOAuth: OAuthOverrides | undefined,
  aliasOAuth: OAuthOverrides | undefined,
  alias: string,
): OAuthOverrides | undefined {
  if (globalOAuth === undefined && aliasOAuth === undefined) return undefined
  const redirectUri = aliasOAuth?.redirectUri ?? globalOAuth?.redirectUri
  let callbackPort: number | undefined
  if (aliasOAuth?.callbackPort !== undefined) {
    callbackPort = aliasOAuth.callbackPort
  } else if (aliasOAuth?.redirectUri !== undefined && new URL(aliasOAuth.redirectUri).protocol === "http:") {
    callbackPort = undefined
  } else {
    callbackPort = globalOAuth?.callbackPort
  }
  checkMergedOAuth(redirectUri, callbackPort, `options.accounts.${alias}.oauth`)
  if (redirectUri === undefined && callbackPort === undefined) return undefined
  return {
    ...(redirectUri === undefined ? {} : { redirectUri }),
    ...(callbackPort === undefined ? {} : { callbackPort }),
  }
}
