import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import type { MethodItem } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { parse } from "yaml"
import { manifest } from "../../src/manifest.ts"

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

/** The repository style's README sections, in the order it gives them. */
const SECTIONS = [
  "What it does",
  "Contract",
  "Highlights",
  "30-second start",
  "Documentation",
  "Development",
  "Release",
  "Licence",
]

/** The contract's five labelled lines, in the standard's order. */
const CONTRACT = ["For", "Not for", "Publishes", "Consumes", "Run by"]

/** The standard's legacy words, as the checker matches them in prose. The brand patterns are assembled so this file
 * carries no brand word itself; the two names match inside a joined or camelCase form, as the brand guard does. */
const LEGACY: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<!@)joe-broadhead\//, "an old repository path"],
  [/\bopencode-mem(?:ory)?\b/, "opencode-mem"],
  [/@joe-broadhead\//, "a package name outside code"],
  [new RegExp(["jel", "ly"].join(""), "i"), "a legacy product name"],
  [new RegExp(["to", "qan"].join(""), "i"), "a legacy product name"],
  [new RegExp(`\\b${["ru", "ne"].join("")}s?\\b`, "i"), "a legacy renderer name"],
  [/\bParley\b/, "Parley"],
  [/\bMneme\b/, "Mneme"],
  [/\b(?:split from|formerly|moved from|renamed from)\b/i, "history"],
]

interface Job {
  readonly "runs-on"?: unknown
  readonly needs?: unknown
  readonly if?: unknown
  readonly uses?: unknown
  readonly with?: unknown
  readonly permissions?: unknown
  readonly steps?: ReadonlyArray<{ readonly run?: unknown; readonly uses?: unknown }>
}

interface Workflow {
  readonly jobs?: Readonly<Record<string, Job>>
}

/** The commit of `we-the-rebel-alliance/.github` whose reusable workflows were reviewed. */
const REUSABLE = "9845d9676dc7424f09171cec82ebefa97e77b88a"

const reusable = (name: string): string => `we-the-rebel-alliance/.github/.github/workflows/${name}@${REUSABLE}`

const read = (path: string): string => readFileSync(join(root, path), "utf8")

/** A Markdown file's prose: its fenced code blocks, HTML comments and inline code removed. */
function prose(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/`[^`\n]*`/g, "")
}

/** Every page a nav names, in order, flattening each section's list. */
function navPages(entries: unknown, into: string[] = []): string[] {
  if (typeof entries === "string") {
    into.push(entries)
    return into
  }
  if (Array.isArray(entries)) {
    for (const entry of entries) navPages(entry, into)
    return into
  }
  if (entries !== null && typeof entries === "object") for (const value of Object.values(entries)) navPages(value, into)
  return into
}

/**
 * A file's `## Contract` lines: each label, its text and where it sits. Fences and comments go, but code spans stay,
 * because a contract line may name only an identifier in code formatting.
 */
function contract(text: string): Array<{ label: string; text: string; at: number }> {
  const body = text.replace(/```[\s\S]*?```/g, "").replace(/<!--[\s\S]*?-->/g, "")
  const heading = /^#{1,6}\s+Contract\s*$/m.exec(body)
  if (heading === null) return []
  const rest = body.slice((heading.index ?? 0) + heading[0].length)
  const end = rest.search(/^#{1,6}\s/m)
  const section = end === -1 ? rest : rest.slice(0, end)
  return CONTRACT.map((label) => {
    const line = new RegExp(`^[ \\t]*[-*][ \\t]+\\*\\*${label}:\\*\\*(.*)$`, "m").exec(section)
    return { label, text: (line?.[1] ?? "").trim(), at: line?.index ?? -1 }
  })
}

const workflow = (path: string): Workflow => parse(read(path), { logLevel: "error" }) as Workflow

/** A job's `run` scripts, trimmed. */
function runs(job: Job | undefined): string[] {
  return (job?.steps ?? []).map((step) => (typeof step.run === "string" ? step.run.trim() : ""))
}

test("the README has the repository style's sections, in its order", () => {
  const text = prose(read("README.md"))
  const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim()
  assert.equal(title, "Tavily")
  const heads = [...text.matchAll(/^##\s+(.+)$/gm)].map((match) => (match[1] ?? "").trim())
  const at = SECTIONS.map((section) => heads.findIndex((head) => head.toLowerCase().startsWith(section.toLowerCase())))
  at.forEach((position, index) => {
    assert.notEqual(position, -1, `README.md has no ## ${SECTIONS[index]} section`)
    if (index > 0)
      assert.ok(
        position > (at[index - 1] ?? -1),
        `README.md puts ## ${SECTIONS[index]} before ## ${SECTIONS[index - 1]}`,
      )
  })
})

test("the README and the docs page state the contract, its five lines in order", () => {
  const files = ["README.md", "docs/reference/contract.md"]
  for (const file of files) {
    const lines = contract(read(file))
    assert.deepEqual(
      lines.map((line) => line.label),
      CONTRACT,
      `${file} does not carry the contract's five lines`,
    )
    lines.forEach((line, index) => {
      assert.notEqual(line.text, "", `${file}'s ${line.label} line says nothing`)
      if (index > 0) assert.ok(line.at > (lines[index - 1]?.at ?? -1), `${file} puts ${line.label} out of order`)
    })
  }
  assert.ok(existsSync(join(root, "docs/reference/contract.md")), "docs/reference/contract.md does not exist")
  assert.match(read("mkdocs.yml"), /^\s+- Contract: reference\/contract\.md$/m, "mkdocs.yml does not name the contract")
})

test("every local link in the README resolves", () => {
  for (const match of read("README.md").matchAll(/\]\(([^)\s]+)\)/g)) {
    const link = match[1] ?? ""
    if (/^(?:https?:|mailto:|#)/.test(link)) continue
    const path = link.split("#")[0] ?? ""
    assert.ok(existsSync(join(root, path)), `README.md links to ${link}, which does not exist`)
  }
})

test("the docs site is Material, and every page its nav names exists", () => {
  const text = read("mkdocs.yml")
  const site = parse(text, { logLevel: "error" }) as { theme?: { name?: unknown }; nav?: unknown }
  assert.equal(site.theme?.name, "material")
  for (const section of ["Getting started", "Guides", "Reference", "Development"])
    assert.match(text, new RegExp(`^  - ${section}:`, "m"), `mkdocs.yml has no ${section} section`)
  const pages = navPages(site.nav).filter((page) => page.endsWith(".md"))
  assert.ok(pages.length >= 4, "mkdocs.yml names no getting started, guides, reference and development pages")
  for (const page of pages) assert.ok(existsSync(join(root, "docs", page)), `mkdocs.yml names docs/${page}, which does not exist`)
  assert.ok(existsSync(join(root, "docs/index.md")), "docs/index.md does not exist")
  const requirements = read("docs/requirements.txt")
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith("#"))
  assert.ok(requirements.length > 0, "docs/requirements.txt is empty")
  for (const line of requirements) assert.match(line, /==/, `docs/requirements.txt leaves ${line} unpinned`)
})

test("the docs site keeps OpenMono and Inter, pins every face and asks no font host", () => {
  const config = parse(read("mkdocs.yml"), { logLevel: "error" }) as { theme?: { font?: unknown } }
  assert.equal(config.theme?.font, false, "mkdocs.yml leaves the theme's font loader on")
  const faces = [
    ["openmono", ["OpenMono-Regular.woff2", "OpenMono-Italic.woff2", "OpenMono-SemiBold.woff2", "OpenMono-Bold.woff2"]],
    ["inter", ["InterVariable.woff2", "InterVariable-Italic.woff2"]],
  ] as const
  const css = read("docs/stylesheets/extra.css")
  for (const [directory, names] of faces) {
    for (const file of ["OFL.txt", "ATTRIBUTION.md"])
      assert.ok(existsSync(join(root, "docs/fonts", directory, file)), `docs/fonts/${directory}/${file} does not exist`)
    const attribution = read(`docs/fonts/${directory}/ATTRIBUTION.md`)
    for (const face of names) {
      const path = join(root, "docs/fonts", directory, face)
      assert.ok(existsSync(path), `docs/fonts/${directory}/${face} does not exist`)
      const sha = createHash("sha256").update(readFileSync(path)).digest("hex")
      assert.ok(attribution.includes(sha), `docs/fonts/${directory}/ATTRIBUTION.md does not pin ${face}`)
      assert.ok(css.includes(`url("../fonts/${directory}/${face}")`), `extra.css does not declare ${face}`)
    }
  }
  assert.match(css, /--md-code-font: "OpenMono"/, "extra.css does not set code in OpenMono")
  assert.match(css, /--md-text-font: "Inter"/, "extra.css does not set text in Inter")
  const pages = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => read(`docs/${path}`))
  const javascripts = readdirSync(join(root, "docs", "javascripts"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".js"))
    .map((path) => read(`docs/javascripts/${path}`))
  const host = /fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net|fonts\.bunny\.net|font[s]ource/
  for (const text of [read("mkdocs.yml"), css, ...pages, ...javascripts])
    assert.doesNotMatch(text, host, "a page, script or stylesheet asks another host for a font")
})

test("the forbidden scan holds no exception for a brand word", () => {
  const path = join(root, ".plugin-kit/forbidden-allow")
  if (existsSync(path)) assert.doesNotMatch(readFileSync(path, "utf8"), /:app-name\b/, "a brand word is allowed")
})

test("actions cover every write-capable tool the plugin owns", () => {
  const method = (name: string): MethodItem => {
    const found = manifest.methods[name]
    assert.ok(found !== undefined, `${name} is declared`)
    return found
  }
  for (const name of Object.keys(manifest.methods)) {
    if (method(name).class === "read") continue
    assert.match(name, /^mcp:/, `${name} is a write the plugin owns, so it needs a declared action`)
  }
  // A tools-only plugin over the vendor's MCP server declares no actions: the vendor owns the tools, so there is no
  // preview and commit for an action to name (plugin-contract contract §6).
  assert.equal(manifest.actions.length, 0, "a tools-only MCP plugin declares no actions")
})

test("the required ci job calls the org's reusable plugin CI on the public runner", () => {
  const jobs = workflow(".github/workflows/ci.yml").jobs ?? {}
  assert.equal(jobs.plugin?.uses, reusable("reusable-plugin-ci.yml"), "ci.yml does not call the reusable plugin CI")
  assert.deepEqual(jobs.plugin?.with, { runner: "boxd-public", install: true }, "the plugin job does not ask for the runner and install")
  assert.equal(jobs.ci?.if, "always()", "the ci job does not always run")
  const needs = jobs.ci?.needs
  assert.ok(Array.isArray(needs) && needs.includes("plugin"), "the ci job does not need plugin")
})

test("the pack job runs the step of npm run check the reusable workflow does not", () => {
  const jobs = workflow(".github/workflows/ci.yml").jobs ?? {}
  const pack = jobs.pack
  assert.equal(pack?.["runs-on"], "boxd-public", "the pack job does not run on boxd-public")
  assert.ok(runs(pack).includes("npm ci --ignore-scripts"), "the pack job does not install the dependencies")
  assert.ok(runs(pack).includes("npm run test:pack"), "the pack job does not run the packed tarball's test")
  const needs = jobs.ci?.needs
  assert.ok(Array.isArray(needs) && needs.includes("pack"), "the ci job does not need pack")
})

test("the brand job runs the brand guard and the ci job needs it", () => {
  const jobs = workflow(".github/workflows/ci.yml").jobs ?? {}
  const brand = jobs.brand
  assert.equal(brand?.["runs-on"], "boxd-public", "the brand job does not run on boxd-public")
  assert.ok(runs(brand).includes("npm run check:brand"), "the brand job does not run the brand guard")
  const needs = jobs.ci?.needs
  assert.ok(Array.isArray(needs) && needs.includes("brand"), "the ci job does not need brand")
})

test("the docs job builds the site strictly and proves its self-hosted fonts", () => {
  const jobs = workflow(".github/workflows/ci.yml").jobs ?? {}
  const docs = jobs.docs
  assert.equal(docs?.["runs-on"], "boxd-public", "the docs job does not run on boxd-public")
  const scripts = runs(docs)
  assert.ok(scripts.some((script) => script.includes("mkdocs build --strict")), "the docs job does not build the site strictly")
  const fonts = scripts.find((script) => script.includes("site/fonts/openmono") && script.includes("--md-code-font"))
  assert.ok(fonts !== undefined, "the docs job does not check the built site's fonts")
  for (const face of ["OpenMono-Regular", "OpenMono-Italic", "OpenMono-SemiBold", "OpenMono-Bold"])
    assert.ok(fonts.includes(face), `the built-site check does not require ${face}`)
  assert.ok(fonts.includes("site/fonts/openmono/") && fonts.includes(".woff2"), "the built-site check does not read the OpenMono faces")
  assert.ok(fonts.includes("site/fonts/inter/InterVariable.woff2"), "the built-site check does not require the Inter faces")
  assert.match(fonts, /--md-code-font: "OpenMono"/, "the built-site check does not set code in OpenMono")
  assert.match(fonts, /--md-text-font: "Inter"/, "the built-site check does not set text in Inter")
  assert.ok(fonts.includes("fonts\\.googleapis\\.com"), "the built-site check does not refuse a font host")
  assert.ok(fonts.includes("font[s]ource"), "the built-site check does not refuse a font package")
  const needs = jobs.ci?.needs
  assert.ok(Array.isArray(needs) && needs.includes("docs"), "the ci job does not need docs")
})

test("the CI workflow runs for the merge queue and cancels a superseded branch run", () => {
  const text = read(".github/workflows/ci.yml")
  assert.match(text, /^ {2}merge_group:\s*$/m, "ci.yml has no merge_group trigger")
  assert.match(text, /^ {2}group: ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}$/m, "ci.yml has no concurrency group")
  assert.match(
    text,
    /^ {2}cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/master' \}\}$/m,
    "ci.yml does not cancel a superseded branch run only",
  )
})

test("the ci job fails unless every job it needs succeeded", () => {
  const jobs = workflow(".github/workflows/ci.yml").jobs ?? {}
  const gate = (jobs.ci?.steps ?? [])
    .map((step) => (typeof step.run === "string" ? step.run : ""))
    .find((script) => script.includes("RESULTS"))
  assert.ok(gate !== undefined, "the ci job has no step that reads the jobs' results")
  const run = (results: string): number =>
    spawnSync("bash", ["-c", gate], { env: { ...process.env, RESULTS: results } }).status ?? -1
  assert.equal(run("success success"), 0, "the ci gate fails when every job passed")
  for (const results of ["success failure", "success skipped", "cancelled success", "failure success"]) {
    const stopped = results.split(" ").find((result) => result !== "success") ?? results
    assert.equal(run(results), 1, `the ci gate passes when a job ended ${stopped}`)
  }
})

test("the docs workflow builds the site and publishes it to Pages from master alone", () => {
  const text = read(".github/workflows/docs.yml")
  const jobs = workflow(".github/workflows/docs.yml").jobs ?? {}
  assert.deepEqual(Object.keys(jobs), ["build", "deploy"], "docs.yml does not build and deploy")
  const build = jobs.build
  assert.equal(build?.["runs-on"], "boxd-public", "the build job does not run on boxd-public")
  assert.ok(runs(build).some((script) => script.includes("mkdocs build --strict")), "the build job does not build the site strictly")
  const buildUses = (build?.steps ?? []).map((step) => step.uses).filter((uses): uses is string => typeof uses === "string")
  for (const action of ["actions/configure-pages@", "actions/upload-pages-artifact@"])
    assert.ok(buildUses.some((uses) => uses.startsWith(action)), `the build job does not use ${action}`)
  const deploy = jobs.deploy
  assert.equal(deploy?.["runs-on"], "boxd-public", "the deploy job does not run on boxd-public")
  assert.equal(
    deploy?.if,
    "github.event_name == 'push' && github.ref == 'refs/heads/master'",
    "the deploy job is not held to a push to master",
  )
  const deployUses = (deploy?.steps ?? []).map((step) => step.uses).filter((uses): uses is string => typeof uses === "string")
  assert.ok(deployUses.some((uses) => uses.startsWith("actions/deploy-pages@")), "the deploy job does not deploy Pages")
  for (const uses of [...buildUses, ...deployUses]) assert.match(uses, /@[0-9a-f]{40}$/, `${uses} is not pinned to a full commit`)
  assert.match(text, /^concurrency:\n {2}group: pages\n {2}cancel-in-progress: false$/m, "docs.yml does not hold one Pages run at a time")
})


test("the release workflow calls the org's reusable plugin release with a write token", () => {
  const jobs = workflow(".github/workflows/release.yml").jobs ?? {}
  assert.deepEqual(Object.keys(jobs), ["release"], "release.yml has a job besides release")
  assert.equal(jobs.release?.uses, reusable("reusable-plugin-release.yml"), "release.yml does not call the reusable release")
  assert.deepEqual(jobs.release?.with, { runner: "boxd-public" }, "the release job does not ask for the public runner")
  assert.deepEqual(jobs.release?.permissions, { contents: "write" }, "the release job cannot create a Release")
})

test("every reusable workflow is pinned to the reviewed commit", () => {
  for (const path of [".github/workflows/ci.yml", ".github/workflows/docs.yml", ".github/workflows/release.yml"]) {
    for (const match of read(path).matchAll(/^\s*uses:\s*(\S+)\s*$/gm)) {
      const reference = match[1] ?? ""
      if (!reference.startsWith("we-the-rebel-alliance/.github/")) continue
      assert.ok(reference.endsWith(`@${REUSABLE}`), `${path} pins ${reference}, not the reviewed commit`)
    }
  }
})

test("no metadata file or docs page uses a legacy word", () => {
  const pages = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => `docs/${path}`)
  const files = ["README.md", "mkdocs.yml", "AGENTS.md", "CONTRIBUTING.md", "package.json", ...pages]
  for (const file of files) {
    const text = prose(read(file))
    for (const [pattern, what] of LEGACY) assert.doesNotMatch(text, pattern, `${file} still uses ${what}`)
  }
})

test("the contract pin matches the manifest, the lockfile and the pages", () => {
  const name = "@we-the-rebel-alliance/plugin-contract"
  const pkg = JSON.parse(read("package.json")) as { readonly devDependencies?: Record<string, string> }
  const lock = JSON.parse(read("package-lock.json")) as {
    readonly packages?: Record<string, { readonly version?: string; readonly resolved?: string; readonly devDependencies?: Record<string, string> }>
  }
  const pin = pkg.devDependencies?.[name] ?? ""
  const tagged = /^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#(v\d+\.\d+\.\d+)$/.exec(pin)
  assert.ok(tagged !== null, "package.json does not pin the contract to a released tag over git+https")
  const tag = tagged[1] as string
  const entry = lock.packages?.[`node_modules/${name}`]
  assert.equal(entry?.version, tag.slice(1), "the lockfile's contract version is not the manifest's tag")
  const resolved = /^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#([0-9a-f]{40})$/.exec(entry?.resolved ?? "")
  assert.ok(resolved !== null, "the lockfile does not resolve the contract over git+https at a full commit")
  const commit = resolved[1] as string
  assert.equal(lock.packages?.[""]?.devDependencies?.[name], pin, "the lockfile's root dependency is not the manifest's pin")
  for (const file of ["README.md", "docs/reference/contract.md"]) {
    const text = read(file)
    assert.ok(text.includes(tag), `${file} does not name the contract tag ${tag}`)
    assert.ok(text.includes(commit), `${file} does not name the contract commit ${commit}`)
  }
  assert.ok(read("CONTRIBUTING.md").includes(pin), "CONTRIBUTING.md does not name the contract pin")
  assert.ok(read("NOTICE").includes(`## ${name} ${tag.slice(1)} (MIT)`), "NOTICE does not name the contract release")
})

test("the organisation defaults are not copied here, and the baseline metadata holds", () => {
  for (const path of [
    ".github/ISSUE_TEMPLATE/bug.yml",
    ".github/ISSUE_TEMPLATE/feature.yml",
    ".github/PULL_REQUEST_TEMPLATE.md",
    "SECURITY.md",
  ])
    assert.ok(!existsSync(join(root, path)), `${path} is a copy of an organisation default`)

  const pkg = JSON.parse(read("package.json")) as { private?: unknown; description?: string }
  assert.equal(pkg.private, true, "package.json is not private")
  const description = pkg.description ?? ""
  assert.ok(description.length > 0 && description.length <= 120, `the description is ${description.length} characters`)
  assert.doesNotMatch(description, /\.$/, "the description ends with a full stop")

  assert.doesNotMatch(read("package-lock.json"), /git\+ssh:\/\//, "package-lock.json resolves a dependency over git+ssh")

  for (const file of readdirSync(join(root, ".github", "workflows")))
    assert.doesNotMatch(read(`.github/workflows/${file}`), /insteadOf/, `${file} rewrites a Git URL`)

  assert.match(read("mkdocs.yml"), /^strict: true$/m, "mkdocs.yml does not build strict")

  const rules = read(".github/CODEOWNERS")
    .split("\n")
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((line) => line !== "" && !line.startsWith("#"))
  assert.deepEqual(rules, [
    "* @we-the-rebel-alliance/plugin-maintainers",
    "/package.json @we-the-rebel-alliance/contract-maintainers",
    "/AGENTS.md @we-the-rebel-alliance/contract-maintainers",
    "/docs/ @we-the-rebel-alliance/contract-maintainers",
  ])
})
