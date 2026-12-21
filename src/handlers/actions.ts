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
 * The commit runs Tavily's own tool through the host's executor, so the vendor's server still performs the call and the
 * session's rules still apply to it. Every parameter the plan holds is revalidated in the commit and forwarded exactly,
 * so a plan the register accepted can never make a call its own schema refuses. Tavily's answers are untrusted data: a
 * result is passed through untouched, and no answer text reaches a preview.
 *
 * The effect is `spend`: every one of these calls uses credits from the signed-in alias, and the plugin sets no limit.
 */
import { redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { COMMIT_INPUT, type MethodCall, type MethodHandler, refusal, RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import type { ServerList } from "../provider/client.ts"
import { callTavilyTool, type ToolHost } from "../provider/tools.ts"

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

/** One HTTPS address of at most `URL_MAX` characters, or a refusal naming it. */
function httpsUrl(value: unknown, key: string): string {
  const trimmed = stringOf(value, key, URL_MAX)
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw invalid(`${key} is not a web address`, `Pass ${key} as an https address, such as https://docs.example.com/guide.`)
  }
  if (url.protocol !== "https:") throw invalid(`${key} is not an https address`, `Pass ${key} as an https address; Tavily reads a page over TLS only.`)
  if (url.hostname === "") throw invalid(`${key} names no host`, `Pass ${key} as an https address with a host, such as https://docs.example.com/guide.`)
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
      description: `The HTTPS pages to read, 1 to ${URLS_MAX}. Prefer addresses a search returned; a guessed address often fails.`,
    },
    extract_depth: { type: "string", title: "Depth", enum: [...EXTRACT_DEPTHS], description: "advanced for a protected site, a table or embedded content; basic everywhere else." },
    include_images: { type: "boolean", title: "Images", description: "Ask for the images each page carries." },
    format: { type: "string", title: "Format", enum: [...FORMATS], description: "markdown keeps the page's structure; text is plainer and can be slower." },
    include_favicon: { type: "boolean", title: "Favicons", description: "Ask for each page's favicon address." },
    query: { type: "string", title: "Relevant passages", minLength: 1, maxLength: 400, description: "Rerank the page's passages by this query. Leave it out for a table, a list or an API answer, which it can cut short." },
    include_usage: { type: "boolean", title: "Credit usage", description: "Ask Tavily to report the credits the call used." },
  },
  required: ["urls"],
  additionalProperties: false,
}

/** The exact `tavily_extract` arguments for one checked input. */
function extractCall(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const urls = stringList(input, "urls", URLS_MAX, URL_MAX)
  if (urls === undefined) throw invalid("urls is missing", `Pass urls as a list of 1 to ${URLS_MAX} https addresses.`)
  const pages = urls.map((url) => httpsUrl(url, "urls"))
  if (new Set(pages).size !== pages.length) throw invalid("urls repeats a page", "Pass each page once; Tavily would read it twice and bill it twice.")
  if (byteLength(pages) > URLS_BYTES_MAX) {
    throw invalid(`urls is ${byteLength(pages)} bytes of JSON, over ${URLS_BYTES_MAX}`, `Read fewer or shorter pages, so the list takes ${URLS_BYTES_MAX} bytes or fewer.`)
  }
  const depth = optionalOneOf(input, "extract_depth", EXTRACT_DEPTHS)
  const images = optionalBoolean(input, "include_images")
  const format = optionalOneOf(input, "format", FORMATS)
  const favicon = optionalBoolean(input, "include_favicon")
  const query = optionalString(input, "query", 400)
  const usage = optionalBoolean(input, "include_usage")
  return {
    urls: pages,
    ...(depth === undefined ? {} : { extract_depth: depth }),
    ...(images === undefined ? {} : { include_images: images }),
    ...(format === undefined ? {} : { format }),
    ...(favicon === undefined ? {} : { include_favicon: favicon }),
    ...(query === undefined ? {} : { query }),
    ...(usage === undefined ? {} : { include_usage: usage }),
  }
}

/** The parameters `tavily_map` and `tavily_crawl` share. */
const SITE_PROPERTIES = {
  url: { type: "string", title: "Address", minLength: 10, maxLength: URL_MAX, description: "The HTTPS address the walk starts from." },
  max_depth: { type: "integer", title: "Depth", minimum: 1, maximum: 10, description: "How far from the starting address to explore, in links." },
  max_breadth: { type: "integer", title: "Breadth", minimum: 1, maximum: 500, description: "How many links to follow per level of the tree." },
  limit: { type: "integer", title: "Limit", minimum: 1, maximum: 500, description: "How many links to process before stopping." },
  instructions: { type: "string", title: "Instructions", minLength: 1, maxLength: 2000, description: "Natural language instructions on which pages to return." },
  select_paths: { type: "array", title: "Only these paths", minItems: 1, maxItems: 20, items: { type: "string", minLength: 1, maxLength: 200 }, description: "Regular expressions on the path, such as /docs/.*" },
  select_domains: { type: "array", title: "Only these domains", minItems: 1, maxItems: 20, items: { type: "string", minLength: 3, maxLength: 200 }, description: "Regular expressions on the domain, such as ^docs.example.com$. Tavily matches them as patterns, not as bare hostnames." },
  allow_external: { type: "boolean", title: "External links", description: "Return links that leave the starting address's own site." },
  include_usage: { type: "boolean", title: "Credit usage", description: "Ask Tavily to report the credits the call used." },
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
  const usage = optionalBoolean(input, "include_usage")
  return {
    url: httpsUrl(input["url"], "url"),
    ...(depth === undefined ? {} : { max_depth: depth }),
    ...(breadth === undefined ? {} : { max_breadth: breadth }),
    ...(limit === undefined ? {} : { limit }),
    ...(instructions === undefined ? {} : { instructions }),
    ...(paths === undefined ? {} : { select_paths: paths }),
    ...(domains === undefined ? {} : { select_domains: domains }),
    ...(external === undefined ? {} : { allow_external: external }),
    ...(usage === undefined ? {} : { include_usage: usage }),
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

/** `tavily_research`'s parameters, as the vendor's server declares them. */
const RESEARCH_INPUT: JsonSchema = {
  type: "object",
  properties: {
    input: {
      type: "string",
      title: "Research task",
      minLength: 1,
      maxLength: 2000,
      description: "A complete description of the research task: the question, the subtopics and what a good answer holds. A plan carries text only; a base64 file list of up to 80,000 words exceeds the plan limit, so run tavily_research directly for files.",
    },
    model: { type: "string", title: "Depth", enum: [...RESEARCH_MODELS], description: "mini for a narrow task with few subtopics, pro for a broad task with many, auto to let Tavily choose at its own cost." },
  },
  required: ["input"],
  additionalProperties: false,
}

/** The exact `tavily_research` arguments for one checked input. */
function researchCall(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const model = optionalOneOf(input, "model", RESEARCH_MODELS)
  return {
    input: stringOf(input["input"], "input", 2000),
    ...(model === undefined ? {} : { model }),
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
    cost: { type: "string", minLength: 1 },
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
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "tool", "input", "trust"],
  additionalProperties: false,
}

/** What a commit answers: the same call, and the vendor's own result. */
const COMMIT_OUTPUT: JsonSchema = {
  type: "object",
  properties: {
    account: { type: "string", minLength: 1 },
    tool: { type: "string", enum: [...TOOLS] },
    input: { type: "object" },
    result: {},
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "tool", "input", "result", "trust"],
  additionalProperties: false,
}

/** What one action declares as its output: a preview's fields, and a commit's result beside them. */
export const ACTION_OUTPUT: JsonSchema = {
  type: "object",
  properties: {
    account: { type: "string", minLength: 1 },
    tool: { type: "string", enum: [...TOOLS] },
    input: { type: "object" },
    result: {},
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

/** A stored plan, revalidated: its exact call, who it reaches, what changes and what it costs. */
interface StoredPlan {
  readonly input: Record<string, unknown>
}

/** Every `changes` line, each cut to the contract's bound, with an empty line dropped. */
const changesOf = (...lines: readonly string[]): string[] => lines.filter((line) => line.trim() !== "").map((line) => clip(line, CHANGE_MAX))

/** The credits a search spends: 1 at basic, fast or ultra-fast, and 2 at advanced. */
function searchCost(input: Record<string, unknown>): string {
  return input["search_depth"] === "advanced"
    ? "Tavily bills 2 credits for one advanced search. The plugin sets no limit and cannot read the balance."
    : "Tavily bills 1 credit for one search at basic, fast or ultra-fast depth, and 2 at advanced. The plugin sets no limit and cannot read the balance."
}

/** The credits an extract spends: 1 per five pages at basic, 2 per five at advanced, and a failed page is free. */
function extractCost(input: Record<string, unknown>): string {
  const pages = Array.isArray(input["urls"]) ? input["urls"].length : 0
  const per = input["extract_depth"] === "advanced" ? 2 : 1
  const credits = per * Math.max(1, Math.ceil(pages / 5))
  return `Tavily bills ${per} credit${per === 1 ? "" : "s"} per five pages read, so up to ${credits} for ${pages} page${pages === 1 ? "" : "s"}; a page that fails to load is free. The plugin sets no limit.`
}

/** The credits a map spends: 1 per ten pages found, and 2 per ten when instructions are given. */
function mapCost(input: Record<string, unknown>): string {
  const limit = typeof input["limit"] === "number" ? input["limit"] : 50
  const per = input["instructions"] === undefined ? 1 : 2
  const credits = per * Math.max(1, Math.ceil(limit / 10))
  return `Tavily bills ${per} credit${per === 1 ? "" : "s"} per ten pages found, so up to ${credits} for a limit of ${limit}${input["instructions"] === undefined ? "" : " with instructions"}. The plugin sets no limit.`
}

/** The credits a crawl spends: a map, plus an extract for every page read. */
function crawlCost(input: Record<string, unknown>): string {
  const limit = typeof input["limit"] === "number" ? input["limit"] : 50
  const mapPer = input["instructions"] === undefined ? 1 : 2
  const extractPer = input["extract_depth"] === "advanced" ? 2 : 1
  const credits = mapPer * Math.max(1, Math.ceil(limit / 10)) + extractPer * Math.max(1, Math.ceil(limit / 5))
  return `Tavily bills a crawl as a map plus an extract for each page it reads: up to ${credits} credits for a limit of ${limit}. The plugin sets no limit.`
}

/** The credits a research task spends, which depends on the depth Tavily chooses. */
function researchCost(input: Record<string, unknown>): string {
  const model = input["model"]
  if (model === "mini") return "Tavily bills a mini research task at 4 to 110 credits. The plugin sets no limit and cannot read the balance."
  if (model === "pro") return "Tavily bills a pro research task at 15 to 250 credits. The plugin sets no limit and cannot read the balance."
  return "Tavily bills a research task at 4 to 110 credits for mini and 15 to 250 for pro; auto lets Tavily choose. The plugin sets no limit."
}

/** What a person is told is about to happen, in sentences of at most 500 characters. */
function draftChanges(draft: Draft, account: string): string[] {
  const billedLine = `Spend credits from the Tavily account ${account}; the plugin sets no limit and cannot read the balance.`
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
      return changesOf(`Run a Tavily research task at ${model} on: "${task}".`, "It answers with a report and its citations, in minutes.", untrusted, billedLine)
    }
  }
}

/** The credit cost of one checked call, in the tool's own terms. */
function costOf(draft: Draft): string {
  switch (draft.tool) {
    case "tavily_search":
      return searchCost(draft.input)
    case "tavily_extract":
      return extractCost(draft.input)
    case "tavily_map":
      return mapCost(draft.input)
    case "tavily_crawl":
      return crawlCost(draft.input)
    case "tavily_research":
      return researchCost(draft.input)
  }
}

/** One checked call, from the input a plan or a stored plan holds. */
function draftOf(tool: Tool, input: Readonly<Record<string, unknown>>): Draft {
  return { tool, input: VENDOR[tool].call(input) }
}

// ── Handlers ────────────────────────────────────────────────────────────

/** What a commit needs: the host's tool list, OpenCode's MCP server list, and the plugin's name. */
interface ActionParts {
  readonly plugin: string
  readonly tool: ToolHost
  readonly mcp: ServerList
}

/** The plan answer, with the account, the exact call, who it reaches, what changes and the credit cost. */
function previewOf(method: string, account: string, draft: Draft): Record<string, unknown> {
  return {
    method,
    output: { account, tool: draft.tool, input: draft.input, trust: "untrusted" },
    reaches: billed(account),
    changes: draftChanges(draft, account),
    cost: costOf(draft),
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
  let rebuilt: Record<string, unknown>
  try {
    rebuilt = VENDOR[tool].call(stored)
  } catch {
    throw planInvalid(`the stored plan's ${tool} parameters are not usable`, "Plan the call again with parameters Tavily accepts, then commit the new planId.")
  }
  if (!sameJson(rebuilt, stored)) throw planInvalid(`the stored plan's ${tool} parameters changed since it was previewed`, "Plan the call again, then commit the new planId.")

  const reaches = plan["reaches"]
  if (!Array.isArray(reaches) || reaches.length === 0 || reaches.length > REACH_MAX) {
    throw planInvalid(`the stored plan does not name 1 to ${REACH_MAX} parties`, "Plan the call again, then commit the new planId.")
  }
  for (const party of reaches) {
    if (!isRecord(party) || typeof party["id"] !== "string" || party["id"] === "" || party["id"].length > REACH_ID_MAX) {
      throw planInvalid("a party the stored plan names is not usable", "Plan the call again, then commit the new planId.")
    }
    if (party["label"] !== undefined && (typeof party["label"] !== "string" || party["label"].length > REACH_LABEL_MAX)) {
      throw planInvalid("a party's label in the stored plan is too long", "Plan the call again, then commit the new planId.")
    }
  }

  const changes = plan["changes"]
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > CHANGES_MAX) {
    throw planInvalid(`the stored plan does not carry 1 to ${CHANGES_MAX} sentences`, "Plan the call again, then commit the new planId.")
  }
  for (const line of changes) {
    if (typeof line !== "string" || line.trim() === "" || line.length > CHANGE_MAX) {
      throw planInvalid(`a sentence in the stored plan is empty or over ${CHANGE_MAX} characters`, "Plan the call again, then commit the new planId.")
    }
  }

  if (typeof plan["cost"] !== "string" || plan["cost"].trim() === "") throw planInvalid("the stored plan carries no cost", "Plan the call again, then commit the new planId.")

  return { input: rebuilt }
}

/** Text parsed as JSON, or undefined when it is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/**
 * Refuse a failure Tavily reported as an ordinary result.
 *
 * Tavily's server sometimes answers a failure inside a successful result: an object with `error` and an integer
 * `status`, or a string, or text, that begins `Research Error:`. It is a failure, never data, and the status decides the
 * code. The message is redacted before it reaches a person, so a token or an address in a vendor line is never repeated.
 */
function refuseFailure(tool: Tool, output: unknown, text: string): void {
  const body = isRecord(output) ? output : parseJson(text)
  const message = failureMessage(body, output, text)
  if (message === undefined) return
  const status = isRecord(body) && typeof body["status"] === "number" ? body["status"] : undefined
  const line = redactReason(clip(message, 120))
  if (status === 401 || status === 403) {
    throw new RegisterError(refusal("NEEDS_SIGN_IN", `Tavily's ${tool} refused the account's sign-in: ${line}`, "Sign in to that account again, then plan the call."))
  }
  if (status === 429) throw new RegisterError(refusal("RATE_LIMITED", `Tavily's ${tool} hit Tavily's rate limit: ${line}`, "Wait a minute, then plan the call again."))
  if (status === 432 || status === 433) {
    throw new RegisterError(refusal("UNAVAILABLE", `Tavily's ${tool} reached the plan's limit: ${line}`, "Check the Tavily plan's remaining credits; a retry fails while the limit stands."))
  }
  throw new RegisterError(refusal("UNAVAILABLE", `Tavily's ${tool} answered a failure: ${line}`, "Try again; if it keeps failing, read the plugin's status."))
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
function planHandler(action: { readonly tool: Tool; readonly commit: string; readonly description: string }): MethodHandler {
  return {
    description: action.description,
    input: VENDOR[action.tool].input,
    output: planSchema(PREVIEW_OUTPUT),
    async run(input, call) {
      const preview = previewOf(action.commit, call.account, draftOf(action.tool, input))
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
function commitHandler(parts: ActionParts, action: { readonly tool: Tool; readonly plan: string; readonly commit: string; readonly description: string }): MethodHandler {
  return {
    description: action.description,
    input: COMMIT_INPUT,
    output: commitSchema,
    async run(_input, call) {
      const plan = storedPlan(call, action.commit, action.tool)
      const answer = await callTavilyTool(parts.tool, parts.mcp, parts.plugin, call.account, action.tool, plan.input, call)
      refuseFailure(action.tool, answer.output, answer.text)
      const result = answer.output === undefined ? (parseJson(answer.text) ?? answer.text) : answer.output
      return { output: { account: call.account, tool: action.tool, input: plan.input, result, trust: "untrusted" }, trust: "untrusted" as const }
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
      "Preview a Tavily research task: the exact task description and depth, that it spends credits from this account and can take minutes, and the credit cost. It researches nothing, and answers the planId commit_research takes.",
    commitDescription: "Commit a plan_research: run the research task it previewed with tavily_research and answer Tavily's own cited report. It takes only the planId commit_research answered.",
  },
]

/** Every plan and commit handler, by the method the manifest declares. */
export function actionHandlers(parts: ActionParts): Record<string, MethodHandler> {
  const table: Record<string, MethodHandler> = {}
  for (const action of ACTIONS) {
    table[action.plan] = planHandler({ tool: action.tool, commit: action.commit, description: action.planDescription })
    table[action.commit] = commitHandler(parts, { tool: action.tool, plan: action.plan, commit: action.commit, description: action.commitDescription })
  }
  return table
}
