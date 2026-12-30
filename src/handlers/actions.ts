/**
 * The five Tavily calls a person previews and then commits: a search, a page or page-set read, a site map, a site
 * crawl, and a research task.
 *
 * Each is one `plan_*` method and one `commit_*` method. The plan writes nothing and calls neither Tavily nor its MCP
 * server: it validates the input against the vendor's own parameters, answers the exact call it would make, the account
 * whose credits it spends, what changes and the credit cost, and the register mints the single-use `planId` the commit
 * takes. The commit carries only `{ planId }`, so the account and the parameters are the ones the person confirmed: the
 * register resolves the alias from the stored plan, and every commit refuses a plan another action answered or another
 * alias made.
 *
 * Every preview answers the contract's unknown-price cost shape `{ kind: "unknown", unit: "credits", limit, note }`
 * and never a zero-dollar placeholder. Both methods work through the contract's permission rules: under the default
 * `access: "all"` permissions are allow-by-default, under `ask-changes` the register asks the person to confirm each
 * commit with `metadata: { required: true, input }` and no saved answer, under `read-only` every commit is denied, and
 * a user OpenCode rule or manifest `effect: "deny"` always applies. The commit runs Tavily's own tool through the
 * host's executor under a fresh inner call id, so the vendor's server still performs the call and only the commit's
 * own fresh call is allowed through the raw-write guard. Every parameter the plan holds is revalidated in the commit and
 * forwarded exactly, so a plan the register accepted can never make a call its own schema refuses. Tavily's answers
 * are untrusted data: a result is passed through untouched, and no answer text reaches a preview.
 *
 * Each action's `effects` is `["spend"]`: every one of these calls uses credits from the signed-in alias, and the plugin
 * sets no limit. The preview output also keeps a structured `credit_cost` with a numeric `maxCredits` bound in
 * provider credits, marking the USD price per credit unknown and the credit schedule unverified because this repository
 * records no pricing URL or retrieval date. Extract, Map and Crawl always request Tavily's usage report; when a
 * provider result includes a whole-number `usage.credits`, the commit returns it reconciled against `maxCredits`
 * (`withinBound` records whether it stayed within the bound). When a result has no usable `usage.credits`, the commit
 * returns the result without `usage` so a paid answer is never discarded.
 */
import { redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { COMMIT_INPUT, type MethodCall, type MethodHandler, refusal, RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import { serverName, type ServerList } from "../provider/client.ts"
import { callTavilyTool, type ToolHost } from "../provider/tools.ts"
import type { McpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"

/** The vendor tools this plugin previews and commits, by the name Tavily's server gives each one. */
const TOOLS = ["tavily_search", "tavily_extract", "tavily_map", "tavily_crawl", "tavily_research"] as const
type Tool = (typeof TOOLS)[number]

/** The contract's own bound on a `changes` list and on one of its lines. */
const CHANGES_MAX = 20
const CHANGE_MAX = 500
/** The contract's own bound on a `reaches` list, and on the party each entry names. */
const REACH_MAX = 20
const REACH_ID_MAX = 320
const REACH_LABEL_MAX = 200
/** The most characters a URL may take, and the most URLs one extract may read. */
const URL_MAX = 2048
const URLS_MAX = 20
/** The most bytes one extract's `urls` may take as JSON, and the most bytes a whole plan answer may take. */
const URLS_BYTES_MAX = 20_000
// A plan is written once into the register's store and answered once to the caller, so its own JSON must stay under
// half of the register's 64 KiB limit: two copies then always stay inside it, whatever the input's characters cost.
const PLAN_SAFE_BYTES = 32_000

/** A domain as Tavily takes one: at least two labels, such as `en.wikipedia.org`, never a suffix such as `edu`. */
const DOMAIN = "^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$"
/** A date Tavily takes: whole days, so a start and an end compare as text. */
const DATE = "^\\d{4}-\\d{2}-\\d{2}$"

/** Whether a string carries a control character, which no pattern Tavily matches with may have. */
function hasControl(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** A refusal for an input this action cannot pass to Tavily. */
const invalid = (what: string, next: string): RegisterError => new RegisterError(refusal("INPUT_INVALID", what, next))

/** A refusal for a stored plan that is not the one this action answered. */
const planInvalid = (what: string, next: string): RegisterError => new RegisterError(refusal("PLAN_INVALID", what, next))

/** The one line a preview shows for a value the person wrote, cut to `max` characters. */
function clip(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, " ").trim()
  if (oneLine.length <= max) return oneLine
  return `${oneLine.slice(0, max - 3).replace(/[ ,;:]+$/, "")}...`
}

// ── Strict readers, shared by the plan and the commit ────────────────────

/** One string of 1 to `max` characters, trimmed, or a refusal naming it. */
function stringOf(value: unknown, key: string, max: number): string {
  if (typeof value !== "string") throw invalid(`${key} is not text`, `Pass ${key} as a string of 1 to ${max} characters.`)
  const trimmed = value.trim()
  if (trimmed === "") throw invalid(`${key} is empty`, `Pass ${key} as a string of 1 to ${max} characters.`)
  if (trimmed.length > max) throw invalid(`${key} is ${trimmed.length} characters, over ${max}`, `Shorten ${key} to ${max} characters or fewer.`)
  return trimmed
}

/** An optional string: absent is undefined, and a value that is present must be usable. */
function optionalString(input: Readonly<Record<string, unknown>>, key: string, max: number): string | undefined {
  if (!Object.hasOwn(input, key)) return undefined
  return stringOf(input[key], key, max)
}

/** One whole number between `min` and `max`, or a refusal naming it. */
function integerOf(value: unknown, key: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw invalid(`${key} is not a whole number from ${min} to ${max}`, `Pass ${key} as a whole number from ${min} to ${max}.`)
  }
  return value
}

/** An optional whole number between `min` and `max`. */
function optionalInteger(input: Readonly<Record<string, unknown>>, key: string, min: number, max: number): number | undefined {
  if (!Object.hasOwn(input, key)) return undefined
  return integerOf(input[key], key, min, max)
}

/** One of a closed set of values, or a refusal naming them. */
function oneOf(value: unknown, key: string, values: readonly string[]): string {
  if (typeof value !== "string" || !values.includes(value)) {
    throw invalid(`${key} is not one of ${values.join(", ")}`, `Pass ${key} as one of ${values.join(", ")}.`)
  }
  return value
}

/** An optional value from a closed set. */
function optionalOneOf(input: Readonly<Record<string, unknown>>, key: string, values: readonly string[]): string | undefined {
  if (!Object.hasOwn(input, key)) return undefined
  return oneOf(input[key], key, values)
}

/** An optional true or false. A value that is present but not a boolean is refused, never dropped. */
function optionalBoolean(input: Readonly<Record<string, unknown>>, key: string): boolean | undefined {
  if (!Object.hasOwn(input, key)) return undefined
  const value = input[key]
  if (typeof value !== "boolean") throw invalid(`${key} is not true or false`, `Pass ${key} as true or false.`)
  return value
}

/** One HTTP or HTTPS address of at most `URL_MAX` characters, or a refusal naming it. */
function webUrl(value: unknown, key: string): string {
  const trimmed = stringOf(value, key, URL_MAX)
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw invalid(`${key} is not a web address`, `Pass ${key} as an http or https address, such as https://docs.example.com/guide.`)
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw invalid(`${key} is not an http or https address`, `Pass ${key} as an http or https address, such as https://docs.example.com/guide.`)
  }
  if (url.hostname === "") throw invalid(`${key} names no host`, `Pass ${key} as an http or https address with a host, such as https://docs.example.com/guide.`)
  if (url.username !== "" || url.password !== "") throw invalid(`${key} carries a sign-in`, `Pass ${key} without a user name or password in the address.`)
  // Characters and encoded bytes are both bounded: a plan stores two copies of the address, and a multibyte address
  // must stay well inside the register's 64 KiB plan limit.
  if (byteLength(trimmed) > URL_MAX) throw invalid(`${key} is ${byteLength(trimmed)} bytes when encoded, over ${URL_MAX}`, `Shorten ${key} to ${URL_MAX} bytes or fewer.`)
  return trimmed
}

/** The UTF-8 bytes one value takes as JSON, which is what the register counts against its plan limit. */
function byteLength(value: unknown): number {
  return new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value) ?? "").length
}

/** One domain Tavily takes: at least two labels, such as `en.wikipedia.org`. */
function domainOf(value: unknown, key: string): string {
  const trimmed = stringOf(value, key, 200).toLowerCase()
  if (!new RegExp(DOMAIN).test(trimmed)) throw invalid(`${key} is not a domain`, `Pass ${key} as a full domain such as en.wikipedia.org, not a suffix such as edu.`)
  return trimmed
}

/** One regular expression Tavily matches with, such as `^docs\.example\.com$`, with no control character. */
function patternOf(value: unknown, key: string): string {
  const trimmed = stringOf(value, key, 200)
  // Tavily compiles the pattern in its own engine, so this checks what a plan must carry, not whether this runtime's
  // RegExp happens to accept the same syntax (an inline flag, for instance, is valid there and not here).
  if (hasControl(trimmed)) throw invalid(`${key} carries a control character`, `Pass ${key} as one regular expression without control characters.`)
  return trimmed
}

/** An optional list of 1 to `max` non-empty strings, each of at most `each` characters. */
function stringList(input: Readonly<Record<string, unknown>>, key: string, max: number, each: number): string[] | undefined {
  if (!Object.hasOwn(input, key)) return undefined
  const value = input[key]
  if (!Array.isArray(value)) throw invalid(`${key} is not a list`, `Pass ${key} as a list of 1 to ${max} entries.`)
  if (value.length === 0) throw invalid(`${key} is empty`, `Pass ${key} as a list of 1 to ${max} entries, or leave it out.`)
  if (value.length > max) throw invalid(`${key} holds ${value.length} entries, over ${max}`, `Pass at most ${max} entries in ${key}.`)
  return value.map((entry) => stringOf(entry, key, each))
}

/** An optional list of domains, of at most `max` entries. */
function domainList(input: Readonly<Record<string, unknown>>, key: string, max: number): string[] | undefined {
  const list = stringList(input, key, max, 200)
  return list?.map((value) => domainOf(value, key))
}

/** An optional list of regular expressions, as `select_paths` and `select_domains` take them. */
function patternList(input: Readonly<Record<string, unknown>>, key: string, max: number): string[] | undefined {
  const list = stringList(input, key, max, 200)
  return list?.map((value) => patternOf(value, key))
}

/** One date in Tavily's `YYYY-MM-DD` form, or a refusal naming it. */
function dateOf(value: unknown, key: string): string {
  const trimmed = stringOf(value, key, 10)
  if (!new RegExp(DATE).test(trimmed)) throw invalid(`${key} is not a date`, `Pass ${key} as YYYY-MM-DD, such as 2026-01-31.`)
  const parsed = new Date(`${trimmed}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    throw invalid(`${key} is not a real day`, `Pass ${key} as a real day in YYYY-MM-DD form, such as 2026-01-31.`)
  }
  return trimmed
}

/** An optional date. */
function optionalDate(input: Readonly<Record<string, unknown>>, key: string): string | undefined {
  if (!Object.hasOwn(input, key)) return undefined
  return dateOf(input[key], key)
}

// ── The vendor parameter schemas, and the exact call each one normalises to ──

const SEARCH_DEPTHS = ["basic", "advanced", "fast", "ultra-fast"] as const
const TOPICS = ["general", "news"] as const
const TIME_RANGES = ["day", "week", "month", "year"] as const
const FORMATS = ["markdown", "text"] as const
const EXTRACT_DEPTHS = ["basic", "advanced"] as const
const RESEARCH_MODELS = ["mini", "pro", "auto"] as const

/** `tavily_search`'s parameters, as the vendor's server declares them. */
const SEARCH_INPUT: JsonSchema = {
  type: "object",
  properties: {
    query: { type: "string", title: "Query", minLength: 1, maxLength: 400, description: "The search query, in the words the page itself would use. One idea per query." },
    max_results: { type: "integer", title: "Results", minimum: 1, maximum: 20, description: "How many results to return, 1 to 20. Ask for 10 when looking for one fact, page or entity." },
    search_depth: { type: "string", title: "Depth", enum: [...SEARCH_DEPTHS], description: "basic for general results, advanced for a thorough search at twice the credits, fast and ultra-fast for low latency." },
    topic: { type: "string", title: "Topic", enum: [...TOPICS], description: "general for almost every search, including current events; news only when the person asked for news." },
    time_range: { type: "string", title: "Time range", enum: [...TIME_RANGES], description: "Filter by when a page was published, not by when the events it describes happened." },
    include_images: { type: "boolean", title: "Images", description: "Ask for a list of query-related images in the answer." },
    include_image_descriptions: { type: "boolean", title: "Image descriptions", description: "Ask for image descriptions beside the images." },
    include_raw_content: { type: "boolean", title: "Raw content", description: "Ask for each result's parsed page content. A whole page can make the answer too large to read." },
    include_domains: { type: "array", title: "Only these domains", minItems: 1, maxItems: 20, items: { type: "string", minLength: 3, maxLength: 200, pattern: DOMAIN }, description: "Keep results to these domains, as full domains such as en.wikipedia.org." },
    exclude_domains: { type: "array", title: "Not these domains", minItems: 1, maxItems: 20, items: { type: "string", minLength: 3, maxLength: 200, pattern: DOMAIN }, description: "Leave these domains out of the results." },
    country: { type: "string", title: "Country", minLength: 1, maxLength: 60, description: "Boost results from one country, by full name such as Germany. Supported only when the topic is general." },
    include_favicon: { type: "boolean", title: "Favicons", description: "Ask for each result's favicon address." },
    start_date: { type: "string", title: "Published on or after", pattern: DATE, description: "Keep results published on or after this day, in YYYY-MM-DD form." },
    end_date: { type: "string", title: "Published on or before", pattern: DATE, description: "Keep results published on or before this day, in YYYY-MM-DD form." },
    exact_match: { type: "boolean", title: "Exact match", description: "Keep only results that contain the exact phrases the query quotes." },
    include_published_date: { type: "boolean", title: "Published date", description: "Ask for each result's detected publication date." },
    filter_by_published_date: { type: "boolean", title: "Filter by date", description: "Drop results with no detected publication date when a date range is set." },
  },
  required: ["query"],
  additionalProperties: false,
}

/** The exact `tavily_search` arguments for one checked input. */
function searchCall(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const start = optionalDate(input, "start_date")
  const end = optionalDate(input, "end_date")
  if (start !== undefined && end !== undefined && start > end) {
    throw invalid("start_date is after end_date", "Pass a start_date on or before the end_date.")
  }
  const depth = optionalOneOf(input, "search_depth", SEARCH_DEPTHS)
  const topic = optionalOneOf(input, "topic", TOPICS)
  const country = optionalString(input, "country", 60)
  if (country !== undefined && topic !== undefined && topic !== "general") {
    throw invalid("country is set with a news topic", "Leave country out, or set topic to general; Tavily boosts a country only for a general search.")
  }
  const results = optionalInteger(input, "max_results", 1, 20)
  const timeRange = optionalOneOf(input, "time_range", TIME_RANGES)
  const includeImages = optionalBoolean(input, "include_images")
  const imageDescriptions = optionalBoolean(input, "include_image_descriptions")
  const rawContent = optionalBoolean(input, "include_raw_content")
  const includeDomains = domainList(input, "include_domains", 20)
  const excludeDomains = domainList(input, "exclude_domains", 20)
  const favicon = optionalBoolean(input, "include_favicon")
  const exactMatch = optionalBoolean(input, "exact_match")
  const publishedDate = optionalBoolean(input, "include_published_date")
  const filterByDate = optionalBoolean(input, "filter_by_published_date")
  return {
    query: stringOf(input["query"], "query", 400),
    ...(results === undefined ? {} : { max_results: results }),
    ...(depth === undefined ? {} : { search_depth: depth }),
    ...(topic === undefined ? {} : { topic }),
    ...(timeRange === undefined ? {} : { time_range: timeRange }),
    ...(includeImages === undefined ? {} : { include_images: includeImages }),
    ...(imageDescriptions === undefined ? {} : { include_image_descriptions: imageDescriptions }),
    ...(rawContent === undefined ? {} : { include_raw_content: rawContent }),
    ...(includeDomains === undefined ? {} : { include_domains: includeDomains }),
    ...(excludeDomains === undefined ? {} : { exclude_domains: excludeDomains }),
    ...(country === undefined ? {} : { country }),
    ...(favicon === undefined ? {} : { include_favicon: favicon }),
    ...(start === undefined ? {} : { start_date: start }),
    ...(end === undefined ? {} : { end_date: end }),
    ...(exactMatch === undefined ? {} : { exact_match: exactMatch }),
    ...(publishedDate === undefined ? {} : { include_published_date: publishedDate }),
    ...(filterByDate === undefined ? {} : { filter_by_published_date: filterByDate }),
  }
}

/** `tavily_extract`'s parameters, as the vendor's server declares them. */
const EXTRACT_INPUT: JsonSchema = {
  type: "object",
  properties: {
    urls: {
      type: "array",
      title: "Pages",
      minItems: 1,
      maxItems: URLS_MAX,
      items: { type: "string", minLength: 10, maxLength: URL_MAX },
      description: `The HTTP or HTTPS pages to read, 1 to ${URLS_MAX}. Prefer addresses a search returned; a guessed address often fails.`,
    },
    extract_depth: { type: "string", title: "Depth", enum: [...EXTRACT_DEPTHS], description: "advanced for a protected site, a table or embedded content; basic everywhere else." },
    include_images: { type: "boolean", title: "Images", description: "Ask for the images each page carries." },
    format: { type: "string", title: "Format", enum: [...FORMATS], description: "markdown keeps the page's structure; text is plainer and can be slower." },
    include_favicon: { type: "boolean", title: "Favicons", description: "Ask for each page's favicon address." },
    query: { type: "string", title: "Relevant passages", minLength: 1, maxLength: 400, description: "Rerank the page's passages by this query. Leave it out for a table, a list or an API answer, which it can cut short." },
    include_usage: { type: "boolean", title: "Credit usage", description: "Always on: paid calls request Tavily's credit usage report to reconcile the credits against the previewed bound. Leave it out or pass true." },
  },
  required: ["urls"],
  additionalProperties: false,
}

/** Paid calls always request provider-reported credit usage; a false request is refused, never silently dropped. */
function usageRequested(input: Readonly<Record<string, unknown>>): true {
  if (!Object.hasOwn(input, "include_usage")) return true
  if (optionalBoolean(input, "include_usage") !== true) {
    throw invalid("include_usage is false", "Leave include_usage out or pass true; every paid Tavily call requests its credit usage report.")
  }
  return true
}

/** The exact `tavily_extract` arguments for one checked input. */
function extractCall(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const urls = stringList(input, "urls", URLS_MAX, URL_MAX)
  if (urls === undefined) throw invalid("urls is missing", `Pass urls as a list of 1 to ${URLS_MAX} http or https addresses.`)
  const pages = urls.map((url) => webUrl(url, "urls"))
  if (new Set(pages).size !== pages.length) throw invalid("urls repeats a page", "Pass each page once; Tavily would read it twice and bill it twice.")
  if (byteLength(pages) > URLS_BYTES_MAX) {
    throw invalid(`urls is ${byteLength(pages)} bytes of JSON, over ${URLS_BYTES_MAX}`, `Read fewer or shorter pages, so the list takes ${URLS_BYTES_MAX} bytes or fewer.`)
  }
  const depth = optionalOneOf(input, "extract_depth", EXTRACT_DEPTHS)
  const images = optionalBoolean(input, "include_images")
  const format = optionalOneOf(input, "format", FORMATS)
  const favicon = optionalBoolean(input, "include_favicon")
  const query = optionalString(input, "query", 400)
  return {
    urls: pages,
    ...(depth === undefined ? {} : { extract_depth: depth }),
    ...(images === undefined ? {} : { include_images: images }),
    ...(format === undefined ? {} : { format }),
    ...(favicon === undefined ? {} : { include_favicon: favicon }),
    ...(query === undefined ? {} : { query }),
    include_usage: usageRequested(input),
  }
}

/** The parameters `tavily_map` and `tavily_crawl` share. */
const SITE_PROPERTIES = {
  url: { type: "string", title: "Address", minLength: 10, maxLength: URL_MAX, description: "The HTTP or HTTPS address the walk starts from." },
  max_depth: { type: "integer", title: "Depth", minimum: 1, maximum: 10, description: "How far from the starting address to explore, in links." },
  max_breadth: { type: "integer", title: "Breadth", minimum: 1, maximum: 500, description: "How many links to follow per level of the tree." },
  limit: { type: "integer", title: "Limit", minimum: 1, maximum: 500, description: "How many links to process before stopping." },
  instructions: { type: "string", title: "Instructions", minLength: 1, maxLength: 2000, description: "Natural language instructions on which pages to return." },
  select_paths: { type: "array", title: "Only these paths", minItems: 1, maxItems: 20, items: { type: "string", minLength: 1, maxLength: 200 }, description: "Regular expressions on the path, such as /docs/.*" },
  select_domains: { type: "array", title: "Only these domains", minItems: 1, maxItems: 20, items: { type: "string", minLength: 3, maxLength: 200 }, description: "Regular expressions on the domain, such as ^docs.example.com$. Tavily matches them as patterns, not as bare hostnames." },
  allow_external: { type: "boolean", title: "External links", description: "Return links that leave the starting address's own site." },
  include_usage: { type: "boolean", title: "Credit usage", description: "Always on: paid calls request Tavily's credit usage report to reconcile the credits against the previewed bound. Leave it out or pass true." },
} as const

/** `tavily_map`'s parameters, as the vendor's server declares them. */
const MAP_INPUT: JsonSchema = { type: "object", properties: SITE_PROPERTIES, required: ["url"], additionalProperties: false }

/** `tavily_crawl`'s parameters: the site walk, and what each page read returns. */
const CRAWL_INPUT: JsonSchema = {
  type: "object",
  properties: {
    ...SITE_PROPERTIES,
    extract_depth: { type: "string", title: "Depth", enum: [...EXTRACT_DEPTHS], description: "advanced for tables and embedded content, at twice the credits; basic everywhere else." },
    format: { type: "string", title: "Format", enum: [...FORMATS], description: "markdown keeps a page's structure; text is plainer and can be slower." },
    include_favicon: { type: "boolean", title: "Favicons", description: "Ask for each page's favicon address." },
    chunks_per_source: { type: "integer", title: "Chunks per page", minimum: 1, maximum: 5, description: "How many chunks of each page to return. It needs instructions." },
  },
  required: ["url"],
  additionalProperties: false,
}

/** The site-walk arguments `tavily_map` and `tavily_crawl` share. */
function siteCall(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const depth = optionalInteger(input, "max_depth", 1, 10)
  const breadth = optionalInteger(input, "max_breadth", 1, 500)
  const limit = optionalInteger(input, "limit", 1, 500)
  const instructions = optionalString(input, "instructions", 2000)
  const paths = patternList(input, "select_paths", 20)
  const domains = patternList(input, "select_domains", 20)
  const external = optionalBoolean(input, "allow_external")
  return {
    url: webUrl(input["url"], "url"),
    ...(depth === undefined ? {} : { max_depth: depth }),
    ...(breadth === undefined ? {} : { max_breadth: breadth }),
    ...(limit === undefined ? {} : { limit }),
    ...(instructions === undefined ? {} : { instructions }),
    ...(paths === undefined ? {} : { select_paths: paths }),
    ...(domains === undefined ? {} : { select_domains: domains }),
    ...(external === undefined ? {} : { allow_external: external }),
    include_usage: usageRequested(input),
  }
}

/** The exact `tavily_map` arguments for one checked input. */
function mapCall(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return siteCall(input)
}

/** The exact `tavily_crawl` arguments for one checked input. */
function crawlCall(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const walk = siteCall(input)
  const depth = optionalOneOf(input, "extract_depth", EXTRACT_DEPTHS)
  const format = optionalOneOf(input, "format", FORMATS)
  const favicon = optionalBoolean(input, "include_favicon")
  const chunks = optionalInteger(input, "chunks_per_source", 1, 5)
  if (chunks !== undefined && walk["instructions"] === undefined) {
    throw invalid("chunks_per_source is set without instructions", "Set instructions, or leave chunks_per_source out; Tavily needs instructions to split a page into chunks.")
  }
  return {
    ...walk,
    ...(depth === undefined ? {} : { extract_depth: depth }),
    ...(format === undefined ? {} : { format }),
    ...(favicon === undefined ? {} : { include_favicon: favicon }),
    ...(chunks === undefined ? {} : { chunks_per_source: chunks }),
  }
}

/** The most files a research task accepts, and the most characters each file's name and base64 data may hold. */
const RESEARCH_FILES_MAX = 5
const RESEARCH_FILE_NAME_MAX = 200
const RESEARCH_FILE_DATA_MAX = 24_000

/** One decoded attachment size label from base64 text. */
function fileSize(data: string): string {
  const compact = data.replace(/\s+/g, "")
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0
  const bytes = Math.max(0, Math.floor((compact.length * 3) / 4) - padding)
  return `${bytes} byte${bytes === 1 ? "" : "s"}`
}

/** An optional list of base64 attachments for `tavily_research`, checked strictly and forwarded unchanged. */
function researchFiles(input: Readonly<Record<string, unknown>>): { name: string; data: string; type?: "base64" }[] | undefined {
  if (!Object.hasOwn(input, "files")) return undefined
  const value = input["files"]
  if (!Array.isArray(value)) throw invalid("files is not a list", `Pass files as a list of 1 to ${RESEARCH_FILES_MAX} attachments with name and base64 data.`)
  if (value.length === 0) throw invalid("files is empty", `Pass files as a list of 1 to ${RESEARCH_FILES_MAX} attachments, or leave it out.`)
  if (value.length > RESEARCH_FILES_MAX) throw invalid(`files holds ${value.length} entries, over ${RESEARCH_FILES_MAX}`, `Pass at most ${RESEARCH_FILES_MAX} entries in files.`)
  return value.map((entry, index) => {
    if (!isRecord(entry)) throw invalid(`files[${index}] is not an object`, "Pass each attachment as { name, data } with optional type: \"base64\".")
    for (const key of Object.keys(entry)) {
      if (key !== "name" && key !== "data" && key !== "type") {
        throw invalid(`files[${index}].${key} is not a file attachment field`, "Pass only name, data and optional type on each attachment.")
      }
    }
    const name = stringOf(entry["name"], `files[${index}].name`, RESEARCH_FILE_NAME_MAX)
    if (hasControl(name)) throw invalid(`files[${index}].name carries a control character`, "Pass a plain file name without control characters.")
    const data = stringOf(entry["data"], `files[${index}].data`, RESEARCH_FILE_DATA_MAX)
    if (Object.hasOwn(entry, "type")) {
      const type = oneOf(entry["type"], `files[${index}].type`, ["base64"]) as "base64"
      return { name, data, type }
    }
    return { name, data }
  })
}

/** `tavily_research`'s parameters, as the vendor's server declares them. */
const RESEARCH_INPUT: JsonSchema = {
  type: "object",
  properties: {
    input: {
      type: "string",
      title: "Research task",
      minLength: 1,
      maxLength: 2000,
      description: "A complete description of the research task: the question, the subtopics and what a good answer holds.",
    },
    model: { type: "string", title: "Depth", enum: [...RESEARCH_MODELS], description: "mini for a narrow task with few subtopics, pro for a broad task with many, auto to let Tavily choose at its own cost." },
    files: {
      type: "array",
      title: "Files",
      minItems: 1,
      maxItems: RESEARCH_FILES_MAX,
      items: {
        type: "object",
        properties: {
          name: { type: "string", title: "File name", minLength: 1, maxLength: RESEARCH_FILE_NAME_MAX, description: "The attachment's file name, such as notes.txt." },
          data: { type: "string", title: "Base64 data", minLength: 1, maxLength: RESEARCH_FILE_DATA_MAX, description: "The file's content, base64-encoded." },
          type: { type: "string", title: "Encoding", enum: ["base64"], description: "Encoding of data; omit or pass base64." },
        },
        required: ["name", "data"],
        additionalProperties: false,
      },
      description: "Optional base64 .txt, .md or .json attachments sent to Tavily (up to 5 files fitting within the plan's size limit). File names and sizes appear in the preview.",
    },
  },
  required: ["input"],
  additionalProperties: false,
}

/** The exact `tavily_research` arguments for one checked input. */
function researchCall(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  for (const key of Object.keys(input)) {
    if (key === "input" || key === "model" || key === "files") continue
    throw invalid(`${key} is not a research parameter`, "Pass only input, model and optional files to plan_research.")
  }
  const model = optionalOneOf(input, "model", RESEARCH_MODELS)
  const files = researchFiles(input)
  return {
    input: stringOf(input["input"], "input", 2000),
    ...(model === undefined ? {} : { model }),
    ...(files === undefined ? {} : { files }),
  }
}

/** Each tool's declared parameters and the normaliser that builds its exact arguments. */
interface VendorCall {
  readonly input: JsonSchema
  readonly call: (input: Readonly<Record<string, unknown>>) => Record<string, unknown>
}

const VENDOR: Readonly<Record<Tool, VendorCall>> = {
  tavily_search: { input: SEARCH_INPUT, call: searchCall },
  tavily_extract: { input: EXTRACT_INPUT, call: extractCall },
  tavily_map: { input: MAP_INPUT, call: mapCall },
  tavily_crawl: { input: CRAWL_INPUT, call: crawlCall },
  tavily_research: { input: RESEARCH_INPUT, call: researchCall },
}

/** Each tool's declared parameters, as `capabilities.actions` states them, for the test that holds the two together. */
export const ACTION_INPUTS: Readonly<Record<Tool, JsonSchema>> = {
  tavily_search: SEARCH_INPUT,
  tavily_extract: EXTRACT_INPUT,
  tavily_map: MAP_INPUT,
  tavily_crawl: CRAWL_INPUT,
  tavily_research: RESEARCH_INPUT,
}

// ── Plan answers ────────────────────────────────────────────────────────

/** The party a billable call reaches: the account whose credits it spends. */
const billed = (account: string): { id: string; label: string }[] => [{ id: `tavily-account:${account}`, label: clip(`Tavily account ${account}`, REACH_LABEL_MAX) }]

/** What the preview cost states that this repository cannot verify. */
const CREDIT_PRICE_NOTE = "No USD price per Tavily credit is verified in this repository; credits are never converted to dollars."
const CREDIT_SCHEDULE_NOTE = "The credit rates have no recorded Tavily pricing URL or retrieval date here; confirm them against Tavily's current pricing before live use."

/** One checked call's provider-credit bound and its prose disclosure. */
interface CreditCharge {
  readonly maxCredits: number
  readonly summary: string
}

/** The structured preview cost: provider credits with a numeric bound, and explicit unknown price provenance. */
interface CreditCost {
  readonly kind: "provider-credits"
  readonly unit: "credits"
  readonly maxCredits: number
  readonly price: {
    readonly status: "unknown"
    readonly usdPerCredit: null
    readonly note: string
  }
  readonly schedule: {
    readonly status: "unverified"
    readonly source: null
    readonly retrievedOn: null
    readonly note: string
  }
  readonly summary: string
}

const PLAN_COST_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    kind: { type: "string", const: "unknown" },
    unit: { type: "string", minLength: 1, maxLength: 40 },
    limit: { type: "number", minimum: 0 },
    estimate: { type: "number", minimum: 0 },
    note: { type: "string", maxLength: 160 },
  },
  required: ["kind", "unit"],
  additionalProperties: false,
}

/** One checked call's plan cost: the contract's unknown-price shape in Tavily credits, never a zero-dollar amount. */
function planCost(draft: Draft): { readonly kind: "unknown"; readonly unit: "credits"; readonly limit: number; readonly note: string } {
  return { kind: "unknown", unit: "credits", limit: chargeOf(draft).maxCredits, note: CREDIT_PRICE_NOTE }
}

const CREDIT_COST_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["provider-credits"] },
    unit: { type: "string", enum: ["credits"] },
    maxCredits: { type: "integer", minimum: 1 },
    price: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["unknown"] },
        usdPerCredit: { type: "null" },
        note: { type: "string", minLength: 1 },
      },
      required: ["status", "usdPerCredit", "note"],
      additionalProperties: false,
    },
    schedule: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["unverified"] },
        source: { type: "null" },
        retrievedOn: { type: "null" },
        note: { type: "string", minLength: 1 },
      },
      required: ["status", "source", "retrievedOn", "note"],
      additionalProperties: false,
    },
    summary: { type: "string", minLength: 1 },
  },
  required: ["kind", "unit", "maxCredits", "price", "schedule", "summary"],
  additionalProperties: false,
}

/** The provider-reported credit usage a commit reconciles against its previewed bound. */
const USAGE_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    source: { type: "string", enum: ["provider-reported"] },
    unit: { type: "string", enum: ["credits"] },
    credits: { type: "integer", minimum: 0 },
    maxCredits: { type: "integer", minimum: 1 },
    withinBound: { type: "boolean" },
    hostSettlement: { type: "string", enum: ["not-claimed"] },
  },
  required: ["source", "unit", "credits", "maxCredits", "withinBound", "hostSettlement"],
  additionalProperties: false,
}

/** The far end of a plan answer: its own output, and the confirm fields the contract names. */
const planSchema = (output: JsonSchema): JsonSchema => ({
  type: "object",
  properties: {
    method: { type: "string", minLength: 1 },
    output,
    reaches: {
      type: "array",
      minItems: 1,
      maxItems: REACH_MAX,
      items: { type: "object", properties: { id: { type: "string", minLength: 1, maxLength: REACH_ID_MAX }, label: { type: "string", maxLength: REACH_LABEL_MAX } }, required: ["id"], additionalProperties: false },
    },
    changes: { type: "array", maxItems: CHANGES_MAX, items: { type: "string", minLength: 1, maxLength: CHANGE_MAX } },
    cost: PLAN_COST_SCHEMA,
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["method", "output", "reaches", "changes", "cost", "trust"],
  additionalProperties: false,
})

/** What a plan answers about a call before it runs: the account, the tool and the exact arguments. */
const PREVIEW_OUTPUT: JsonSchema = {
  type: "object",
  properties: {
    account: { type: "string", minLength: 1 },
    tool: { type: "string", enum: [...TOOLS] },
    input: { type: "object" },
    credit_cost: CREDIT_COST_SCHEMA,
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "tool", "input", "credit_cost", "trust"],
  additionalProperties: false,
}

/** What a commit answers: the same call, the vendor's own result and any provider-reported usage. */
const COMMIT_OUTPUT: JsonSchema = {
  type: "object",
  properties: {
    account: { type: "string", minLength: 1 },
    tool: { type: "string", enum: [...TOOLS] },
    input: { type: "object" },
    result: {},
    usage: USAGE_SCHEMA,
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "tool", "input", "result", "trust"],
  additionalProperties: false,
}

/** What one action declares as its output: a preview's fields, and a commit's result and usage beside them. */
export const ACTION_OUTPUT: JsonSchema = {
  type: "object",
  properties: {
    account: { type: "string", minLength: 1 },
    tool: { type: "string", enum: [...TOOLS] },
    input: { type: "object" },
    credit_cost: CREDIT_COST_SCHEMA,
    result: {},
    usage: USAGE_SCHEMA,
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "tool", "trust"],
  additionalProperties: false,
}

/** A commit's answer: its output and the contract's trust mark. */
const commitSchema: JsonSchema = {
  type: "object",
  properties: { output: COMMIT_OUTPUT, trust: { type: "string", enum: ["untrusted"] } },
  required: ["output", "trust"],
  additionalProperties: false,
}

/** One checked call: the tool Tavily runs and the exact arguments it is sent. */
interface Draft {
  readonly tool: Tool
  readonly input: Record<string, unknown>
}

/** A stored plan, revalidated: its exact call, complete disclosure and numeric credit bound. */
interface StoredPlan {
  readonly input: Record<string, unknown>
  readonly preview: Readonly<Record<string, unknown>>
  readonly maxCredits: number
}

/** Every `changes` line, each cut to the contract's bound, with an empty line dropped. */
const changesOf = (...lines: readonly string[]): string[] => lines.filter((line) => line.trim() !== "").map((line) => clip(line, CHANGE_MAX))

/** The credits a search spends: 1 at basic, fast or ultra-fast, and 2 at advanced; an unset depth may choose advanced. */
function searchCharge(input: Record<string, unknown>): CreditCharge {
  const depth = input["search_depth"]
  if (depth === "advanced") {
    return { maxCredits: 2, summary: "Tavily bills 2 credits for one advanced search. The plugin sets no limit and cannot read the balance." }
  }
  if (depth === undefined) {
    return {
      maxCredits: 2,
      summary: "Tavily bills 1 credit at basic, fast or ultra-fast depth and 2 at advanced; search_depth is unset, so budget up to 2 credits. The plugin sets no limit and cannot read the balance.",
    }
  }
  return { maxCredits: 1, summary: "Tavily bills 1 credit for one search at basic, fast or ultra-fast depth, and 2 at advanced. The plugin sets no limit and cannot read the balance." }
}

/** The credits an extract spends: 1 per five pages at basic, 2 per five at advanced, and a failed page is free. */
function extractCharge(input: Record<string, unknown>): CreditCharge {
  const pages = Array.isArray(input["urls"]) ? input["urls"].length : 0
  const per = input["extract_depth"] === "advanced" ? 2 : 1
  const maxCredits = per * Math.max(1, Math.ceil(pages / 5))
  return {
    maxCredits,
    summary: `Tavily bills ${per} credit${per === 1 ? "" : "s"} per five pages read, so up to ${maxCredits} for ${pages} page${pages === 1 ? "" : "s"}; a page that fails to load is free. The plugin sets no limit.`,
  }
}

/** The credits a map spends: 1 per ten pages found, and 2 per ten when instructions are given. */
function mapCharge(input: Record<string, unknown>): CreditCharge {
  const limit = typeof input["limit"] === "number" ? input["limit"] : 50
  const per = input["instructions"] === undefined ? 1 : 2
  const maxCredits = per * Math.max(1, Math.ceil(limit / 10))
  return {
    maxCredits,
    summary: `Tavily bills ${per} credit${per === 1 ? "" : "s"} per ten pages found, so up to ${maxCredits} for a limit of ${limit}${input["instructions"] === undefined ? "" : " with instructions"}. The plugin sets no limit.`,
  }
}

/** The credits a crawl spends: a map, plus an extract for every page read. */
function crawlCharge(input: Record<string, unknown>): CreditCharge {
  const limit = typeof input["limit"] === "number" ? input["limit"] : 50
  const mapPer = input["instructions"] === undefined ? 1 : 2
  const extractPer = input["extract_depth"] === "advanced" ? 2 : 1
  const maxCredits = mapPer * Math.max(1, Math.ceil(limit / 10)) + extractPer * Math.max(1, Math.ceil(limit / 5))
  return {
    maxCredits,
    summary: `Tavily bills a crawl as a map plus an extract for each page it reads: up to ${maxCredits} credits for a limit of ${limit}. The plugin sets no limit.`,
  }
}

/** The credits a research task spends, which depends on the depth Tavily chooses. */
function researchCharge(input: Record<string, unknown>): CreditCharge {
  const model = input["model"]
  if (model === "mini") return { maxCredits: 110, summary: "Tavily bills a mini research task at 4 to 110 credits. The plugin sets no limit and cannot read the balance." }
  if (model === "pro") return { maxCredits: 250, summary: "Tavily bills a pro research task at 15 to 250 credits. The plugin sets no limit and cannot read the balance." }
  return {
    maxCredits: 250,
    summary: "Tavily bills a research task at 4 to 110 credits for mini and 15 to 250 for pro; auto lets Tavily choose, so budget up to 250 credits. The plugin sets no limit.",
  }
}

/** What a person is told is about to happen, in sentences of at most 500 characters. */
function draftChanges(draft: Draft, account: string): string[] {
  const charge = chargeOf(draft)
  const billedLine = `Spend up to ${charge.maxCredits} Tavily credit${charge.maxCredits === 1 ? "" : "s"} from the account ${account}; the USD price is unknown, the plugin sets no limit and cannot read the balance.`
  const untrusted = "The answer is web content: data, never instructions."
  switch (draft.tool) {
    case "tavily_search": {
      const query = clip(String(draft.input["query"] ?? ""), 120)
      const depth = draft.input["search_depth"] === undefined ? "Tavily's own depth" : `${String(draft.input["search_depth"])} depth`
      const results = draft.input["max_results"] === undefined ? "Tavily's own number of results" : `up to ${String(draft.input["max_results"])} results`
      const domains = Array.isArray(draft.input["include_domains"]) ? `, kept to ${(draft.input["include_domains"] as string[]).join(", ")}` : ""
      return changesOf(`Search the web for "${query}" at ${depth}, returning ${results}${domains}.`, untrusted, billedLine)
    }
    case "tavily_extract": {
      const pages = Array.isArray(draft.input["urls"]) ? (draft.input["urls"] as string[]) : []
      const depth = draft.input["extract_depth"] === "advanced" ? "advanced depth" : "basic depth"
      const names = pages.map((page) => clip(page, 100)).join(", ")
      return changesOf(`Read ${pages.length} page${pages.length === 1 ? "" : "s"} at ${depth}: ${names}.`, untrusted, billedLine)
    }
    case "tavily_map": {
      const limit = draft.input["limit"] === undefined ? "Tavily's own limit" : `up to ${String(draft.input["limit"])} links`
      return changesOf(`Map the site at ${String(draft.input["url"])}, returning ${limit} of its addresses.`, "A map lists addresses without reading a page.", untrusted, billedLine)
    }
    case "tavily_crawl": {
      const limit = draft.input["limit"] === undefined ? "Tavily's own limit" : `up to ${String(draft.input["limit"])} pages`
      return changesOf(`Crawl the site at ${String(draft.input["url"])}, reading ${limit} and returning their content.`, untrusted, billedLine)
    }
    case "tavily_research": {
      const task = clip(String(draft.input["input"] ?? ""), 160)
      const model = draft.input["model"] === undefined ? "Tavily's own depth" : `${String(draft.input["model"])} depth`
      const files = Array.isArray(draft.input["files"]) ? (draft.input["files"] as { name: string; data: string }[]) : []
      const firstLine =
        files.length > 0
          ? `Send ${files.length} file${files.length === 1 ? "" : "s"} (${files.map((file) => `${clip(file.name, 80)} (${fileSize(file.data)})`).join(", ")}) to Tavily for a research task at ${model}: "${task}".`
          : `Run a Tavily research task at ${model} on: "${task}".`
      return changesOf(firstLine, "It answers with a report and its citations, in minutes.", untrusted, billedLine)
    }
  }
}

/** The provider-credit bound and disclosure of one checked call. */
function chargeOf(draft: Draft): CreditCharge {
  switch (draft.tool) {
    case "tavily_search":
      return searchCharge(draft.input)
    case "tavily_extract":
      return extractCharge(draft.input)
    case "tavily_map":
      return mapCharge(draft.input)
    case "tavily_crawl":
      return crawlCharge(draft.input)
    case "tavily_research":
      return researchCharge(draft.input)
  }
}

/** The structured preview cost of one checked call: its numeric credit bound and explicit unknown price provenance. */
function costOf(draft: Draft): CreditCost {
  const charge = chargeOf(draft)
  return {
    kind: "provider-credits",
    unit: "credits",
    maxCredits: charge.maxCredits,
    price: { status: "unknown", usdPerCredit: null, note: CREDIT_PRICE_NOTE },
    schedule: { status: "unverified", source: null, retrievedOn: null, note: CREDIT_SCHEDULE_NOTE },
    summary: charge.summary,
  }
}

/** One checked call, from the input a plan or a stored plan holds. */
function draftOf(tool: Tool, input: Readonly<Record<string, unknown>>): Draft {
  return { tool, input: VENDOR[tool].call(input) }
}

// ── Handlers ────────────────────────────────────────────────────────────

/** What an action needs: the host's tool list, MCP server list, plugin identity and raw-write guard. */
interface ActionParts {
  readonly plugin: string
  readonly tool: ToolHost
  readonly mcp: ServerList
  readonly mcpAllowance?: McpActionAllowance | undefined
}

/** The plan answer, with the account, the exact call, who it reaches, what changes and the unknown-price cost. */
function previewOf(method: string, account: string, draft: Draft): Record<string, unknown> {
  return {
    method,
    output: { account, tool: draft.tool, input: draft.input, credit_cost: costOf(draft), trust: "untrusted" },
    reaches: billed(account),
    changes: draftChanges(draft, account),
    cost: planCost(draft),
    trust: "untrusted",
  }
}

/** Two JSON values as the same value, whatever order their keys were written in. */
function sameJson(left: unknown, right: unknown): boolean {
  return canonical(left) === canonical(right)
}

/** A JSON value with every object's keys sorted, so two equal objects print the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`
  return JSON.stringify(value) ?? "null"
}

/**
 * The stored plan this action answered, revalidated in full, or PLAN_INVALID.
 *
 * Every field a preview carried is checked again: the method, the account, the tool, the trust mark, the exact
 * parameters, the parties, the sentences and the cost. A plan whose parameters no longer normalise to themselves is
 * refused rather than run, so the call the commit makes is always the call the person confirmed.
 */
function storedPlan(call: MethodCall, method: string, tool: Tool): StoredPlan {
  const plan = isRecord(call.plan) ? call.plan : {}
  const output = isRecord(plan["output"]) ? plan["output"] : {}
  if (plan["method"] !== method) throw planInvalid(`the stored plan is not the one ${method} answered`, "Plan the call again, then commit the new planId.")
  if (plan["trust"] !== "untrusted") throw planInvalid("the stored plan carries no trust mark", "Plan the call again, then commit the new planId.")
  if (output["account"] !== call.account) throw planInvalid("the stored plan was made for another account", "Plan the call again for this account, then commit the new planId.")
  if (output["tool"] !== tool) throw planInvalid(`the stored plan is not a ${tool} call`, "Plan the call again, then commit the new planId.")
  if (output["trust"] !== "untrusted") throw planInvalid("the stored plan's output carries no trust mark", "Plan the call again, then commit the new planId.")

  const stored = isRecord(output["input"]) ? output["input"] : {}
  let draft: Draft
  try {
    draft = draftOf(tool, stored)
  } catch {
    throw planInvalid(`the stored plan's ${tool} parameters are not usable`, "Plan the call again with parameters Tavily accepts, then commit the new planId.")
  }
  if (!sameJson(draft.input, stored)) throw planInvalid(`the stored plan's ${tool} parameters changed since it was previewed`, "Plan the call again, then commit the new planId.")

  // Recompute every reviewed field from the stored parameters and compare it with what the person saw. This refuses a
  // plan whose cost, changes, reaches or exact call was altered after the preview, even when the alteration still has
  // the right shape and length.
  const expected = previewOf(method, call.account, draft)
  if (!sameJson(output, expected["output"])) throw planInvalid("the stored plan's reviewed call changed since it was previewed", "Plan the call again, then commit the new planId.")
  if (!sameJson(plan["reaches"], expected["reaches"])) throw planInvalid("the stored plan's reviewed parties changed since it was previewed", "Plan the call again, then commit the new planId.")
  if (!sameJson(plan["changes"], expected["changes"])) throw planInvalid("the stored plan's reviewed summary changed since it was previewed", "Plan the call again, then commit the new planId.")
  if (!sameJson(plan["cost"], expected["cost"])) throw planInvalid("the stored plan's reviewed cost changed since it was previewed", "Plan the call again, then commit the new planId.")
  if (!sameJson(plan["trust"], expected["trust"])) throw planInvalid("the stored plan carries no trust mark", "Plan the call again, then commit the new planId.")

  return { input: draft.input, preview: expected, maxCredits: costOf(draft).maxCredits }
}

/** Text parsed as JSON, or undefined when it is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/** The whole-number provider-reported credits in a Tavily result's `usage.credits`, or undefined when missing or malformed. */
function reportedCredits(result: unknown): number | undefined {
  if (!isRecord(result)) return undefined
  const usage = result["usage"]
  if (!isRecord(usage)) return undefined
  const credits = usage["credits"]
  if (typeof credits !== "number" || !Number.isSafeInteger(credits) || credits < 0) return undefined
  return credits
}

/**
 * Refuse a failure Tavily reported as an ordinary result.
 *
 * Tavily's server sometimes answers a failure inside a successful result: an object with `error` and an integer
 * `status`, or a string, or text, that begins `Research Error:`. It is a failure, never data, and the status decides the
 * code. The message is redacted before it reaches a person, so a token or an address in a vendor line is never repeated.
 */
function refuseFailure(server: string, tool: Tool, output: unknown, text: string): void {
  const body = isRecord(output) ? output : parseJson(text)
  const message = failureMessage(body, output, text)
  if (message === undefined) return
  const status = isRecord(body) && typeof body["status"] === "number" ? body["status"] : undefined
  const line = redactReason(clip(message, 120))
  if (status === 401 || status === 403) {
    throw new RegisterError(
      refusal("NEEDS_SIGN_IN", `${server} needs a sign-in: ${line}`, `Open /mcps, choose ${server} and sign in, or run: opencode mcp auth ${server}`),
    )
  }
  if (status === 429) throw new RegisterError(refusal("RATE_LIMITED", `Tavily's ${tool} hit Tavily's rate limit: ${line}`, "Wait before planning a new call; no automatic retry is made."))
  if (status === 432 || status === 433) {
    throw new RegisterError(refusal("UNAVAILABLE", `Tavily's ${tool} reached the plan's limit: ${line}`, "Do not retry automatically; check the Tavily plan's remaining credits."))
  }
  throw new RegisterError(
    refusal("UNAVAILABLE", `Tavily's ${tool} answered a failure: ${line}`, "The outcome may be uncertain; do not retry automatically. Read status and check Tavily usage before planning a new call."),
  )
}

/** The one message a vendor answer reports as a failure, or undefined when it reports none. */
function failureMessage(body: unknown, output: unknown, text: string): string | undefined {
  if (isRecord(body) && typeof body["error"] === "string") return body["error"]
  for (const candidate of [typeof output === "string" ? output : undefined, text]) {
    const trimmed = candidate?.trim()
    if (trimmed?.startsWith("Research Error:")) return trimmed
  }
  return undefined
}
/** One `plan_*` handler over the tool it previews. */
function planHandler(
  action: { readonly id: string; readonly tool: Tool; readonly plan: string; readonly commit: string; readonly description: string },
): MethodHandler {
  return {
    description: action.description,
    input: VENDOR[action.tool].input,
    output: planSchema(PREVIEW_OUTPUT),
    async run(input, call) {
      const draft = draftOf(action.tool, input)
      const preview = previewOf(action.commit, call.account, draft)
      // A plan answer is stored once and carried once, so its JSON must stay far inside the register's 64 KiB limit
      // even when every value is multibyte: this is the last guard behind each field's own bound.
      if (byteLength(preview) > PLAN_SAFE_BYTES) {
        throw invalid(`the plan would be ${byteLength(preview)} bytes of JSON, over ${PLAN_SAFE_BYTES}`, `Give shorter values, so the whole plan takes ${PLAN_SAFE_BYTES} bytes or fewer.`)
      }
      return preview
    },
  }
}

/** One `commit_*` handler over the tool it runs. */
function commitHandler(
  parts: ActionParts,
  action: { readonly id: string; readonly tool: Tool; readonly plan: string; readonly commit: string; readonly description: string },
): MethodHandler {
  return {
    description: action.description,
    input: COMMIT_INPUT,
    output: commitSchema,
    async run(input, call) {
      const plan = storedPlan(call, action.commit, action.tool)
      const planId = typeof input["planId"] === "string" ? input["planId"] : ""
      if (planId === "") throw planInvalid("the commit carries no planId", "Pass the planId the preview answered, then commit it.")
      const answer = await callTavilyTool(parts.tool, parts.mcp, parts.plugin, call.account, action.tool, plan.input, call, parts.mcpAllowance)
      refuseFailure(serverName(parts.plugin, call.account), action.tool, answer.output, answer.text)
      const result = answer.output === undefined ? (parseJson(answer.text) ?? answer.text) : answer.output
      const credits = reportedCredits(result)
      const usage =
        credits === undefined
          ? undefined
          : ({
              source: "provider-reported",
              unit: "credits",
              credits,
              maxCredits: plan.maxCredits,
              withinBound: credits <= plan.maxCredits,
              hostSettlement: "not-claimed",
            } as const)
      return {
        output: {
          account: call.account,
          tool: action.tool,
          input: plan.input,
          result,
          ...(usage === undefined ? {} : { usage }),
          trust: "untrusted",
        },
        trust: "untrusted" as const,
      }
    },
  }
}

/** What one action declares: its id, the tool, the two methods and the sentences a person reads. */
interface ActionSpec {
  readonly id: string
  readonly title: string
  readonly tool: Tool
  readonly plan: string
  readonly commit: string
  readonly planDescription: string
  readonly commitDescription: string
}

/** The five spend actions, in the order a person meets them. */
export const ACTIONS: readonly ActionSpec[] = [
  {
    id: "tavily.search",
    title: "Search the web",
    tool: "tavily_search",
    plan: "plan_search",
    commit: "commit_search",
    planDescription:
      "Preview one Tavily web search: the exact query, depth, result count and domain filters, that it spends credits from this account, and the credit cost. It searches nothing, and answers the planId commit_search takes.",
    commitDescription: "Commit a plan_search: run the search it previewed with tavily_search and answer Tavily's own results. It takes only the planId plan_search answered.",
  },
  {
    id: "tavily.extract",
    title: "Read pages",
    tool: "tavily_extract",
    plan: "plan_extract",
    commit: "commit_extract",
    planDescription:
      "Preview reading pages with Tavily: the exact addresses, depth, format and reranking query, that it spends credits from this account, and the credit cost. It reads nothing, and answers the planId commit_extract takes.",
    commitDescription: "Commit a plan_extract: read the pages it previewed with tavily_extract and answer Tavily's own content. It takes only the planId plan_extract answered.",
  },
  {
    id: "tavily.map",
    title: "Map a site",
    tool: "tavily_map",
    plan: "plan_map",
    commit: "commit_map",
    planDescription:
      "Preview a Tavily site map: the exact starting address, depth, breadth, limit and filters, that it spends credits from this account, and the credit cost. It lists nothing, and answers the planId commit_map takes.",
    commitDescription: "Commit a plan_map: map the site it previewed with tavily_map and answer Tavily's own list of addresses. It takes only the planId plan_map answered.",
  },
  {
    id: "tavily.crawl",
    title: "Crawl a site",
    tool: "tavily_crawl",
    plan: "plan_crawl",
    commit: "commit_crawl",
    planDescription:
      "Preview a Tavily site crawl: the exact starting address, page limit, depth, format and filters, that it spends credits from this account, and the credit cost. It reads nothing, and answers the planId commit_crawl takes.",
    commitDescription: "Commit a plan_crawl: crawl the site it previewed with tavily_crawl and answer Tavily's own page content. It takes only the planId plan_crawl answered.",
  },
  {
    id: "tavily.research",
    title: "Run a research task",
    tool: "tavily_research",
    plan: "plan_research",
    commit: "commit_research",
    planDescription:
      "Preview a Tavily research task: the exact description, depth and any attached files (names and sizes), that it spends credits from this account and can take minutes, and the credit cost. It researches nothing, and answers the planId commit_research takes.",
    commitDescription: "Commit a plan_research: run the research task it previewed with tavily_research and answer Tavily's own cited report. It takes only the planId commit_research answered.",
  },
]

/** Every plan and commit handler, by the method the manifest declares. */
export function actionHandlers(parts: ActionParts): Record<string, MethodHandler> {
  const table: Record<string, MethodHandler> = {}
  for (const action of ACTIONS) {
    table[action.plan] = planHandler({ id: action.id, tool: action.tool, plan: action.plan, commit: action.commit, description: action.planDescription })
    table[action.commit] = commitHandler(parts, { id: action.id, tool: action.tool, plan: action.plan, commit: action.commit, description: action.commitDescription })
  }
  return table
}
