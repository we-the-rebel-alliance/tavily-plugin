import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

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

/** The standard's legacy words, as the checker matches them in prose. */
const LEGACY: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<!@)joe-broadhead\//, "an old repository path"],
  [/\bopencode-mem(?:ory)?\b/, "opencode-mem"],
  [/@joe-broadhead\//, "a package name outside code"],
  [/\bhey[- ]?jelly\b/i, "HeyJelly"],
  [/\bJelly\b/, "Jelly, capitalised"],
  [/\bParley\b/, "Parley"],
  [/\bMneme\b/, "Mneme"],
  [/\btoqan artifacts\b/i, "toqan artifacts"],
  [/\b(?:split from|formerly|moved from|renamed from)\b/i, "history"],
]

interface Job {
  readonly "runs-on"?: unknown
  readonly needs?: unknown
  readonly if?: unknown
  readonly steps?: ReadonlyArray<{ readonly run?: unknown; readonly uses?: unknown }>
}

interface Workflow {
  readonly jobs?: Readonly<Record<string, Job>>
}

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

/** The `run` scripts of a workflow's steps, in order across its jobs. */
function stepScripts(path: string): string[] {
  return Object.values(workflow(path).jobs ?? {}).flatMap((job) =>
    (job.steps ?? []).map((step) => (typeof step.run === "string" ? step.run : "")),
  )
}

/** The first step script and trimmed line that match the pattern, with the script's place in the workflow. */
function findLine(path: string, pattern: RegExp): { readonly at: number; readonly line: string } | undefined {
  const scripts = stepScripts(path)
  for (const [at, script] of scripts.entries()) {
    for (const line of script.split("\n")) {
      if (pattern.test(line.trim())) return { at, line: line.trim() }
    }
  }
  return undefined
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

test("the required ci job waits for a docs job that builds the site on the public runner", () => {
  const jobs = workflow(".github/workflows/ci.yml").jobs ?? {}
  const docs = jobs.docs
  assert.ok(docs !== undefined, "ci.yml has no docs job")
  assert.equal(docs["runs-on"], "boxd-public")
  assert.ok(
    (docs.steps ?? []).some((step) => typeof step.run === "string" && step.run.includes("mkdocs build --strict")),
    "the docs job does not run mkdocs build --strict",
  )
  const needs = jobs.ci?.needs
  assert.ok(Array.isArray(needs) && needs.includes("docs"), "the ci job does not need docs")
})

test("the docs workflow deploys to Pages only from a push to master", () => {
  const jobs = workflow(".github/workflows/docs.yml").jobs ?? {}
  for (const [name, job] of Object.entries(jobs))
    assert.equal(job["runs-on"], "boxd-public", `the ${name} job does not run on boxd-public`)
  const deploying = Object.entries(jobs).filter(([, job]) =>
    (job.steps ?? []).some((step) => typeof step.uses === "string" && step.uses.startsWith("actions/deploy-pages@")),
  )
  assert.equal(deploying.length, 1, "docs.yml has no single deploy job")
  assert.equal(deploying[0]?.[1].if, "github.event_name == 'push' && github.ref == 'refs/heads/master'")
})

test("the Release's SHA256SUMS names bare files, so sha256sum -c passes on a download", () => {
  const write = findLine(".github/workflows/release.yml", /sha256sum\b.*> .*SHA256SUMS\)?$/)
  assert.ok(write !== undefined, "release.yml writes no SHA256SUMS")
  assert.equal(
    write.line,
    "(cd release && sha256sum ./*.tgz ./conformance.json > SHA256SUMS)",
    "release.yml writes SHA256SUMS with a folder in each name",
  )
  const check = findLine(".github/workflows/release.yml", /sha256sum -c SHA256SUMS\)?$/)
  assert.ok(check !== undefined, "release.yml does not check SHA256SUMS")
  assert.equal(check.line, "(cd release && sha256sum -c SHA256SUMS)", "release.yml checks SHA256SUMS somewhere else")
  assert.ok(check.at > write.at, "release.yml checks SHA256SUMS before it writes them")

  const directory = mkdtempSync(join(tmpdir(), "release-sums-"))
  const download = mkdtempSync(join(tmpdir(), "release-download-"))
  try {
    mkdirSync(join(directory, "release"))
    writeFileSync(join(directory, "release", "example-0.0.0.tgz"), "the tarball")
    writeFileSync(join(directory, "release", "conformance.json"), "{}\n")
    execFileSync("bash", ["-c", `set -euo pipefail\n${write.line}\n${check.line}`], { cwd: directory, stdio: "pipe" })
    const sums = readFileSync(join(directory, "release", "SHA256SUMS"), "utf8").trim().split("\n")
    assert.equal(sums.length, 2, "SHA256SUMS does not name both release files")
    for (const line of sums) {
      const name = line.split(/\s+/).slice(1).join(" ")
      assert.match(name, /^\.\/[^/]+$/, `SHA256SUMS names ${name}, not a file beside it`)
    }
    for (const file of ["example-0.0.0.tgz", "conformance.json", "SHA256SUMS"]) {
      copyFileSync(join(directory, "release", file), join(download, file))
    }
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: download, stdio: "pipe" })
  } finally {
    rmSync(directory, { recursive: true, force: true })
    rmSync(download, { recursive: true, force: true })
  }
})

test("no metadata file or docs page uses a legacy word", () => {
  const pages = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => `docs/${path}`)
  const files = ["README.md", "mkdocs.yml", "AGENTS.md", "CONTRIBUTING.md", "SECURITY.md", "package.json", ...pages]
  for (const file of files) {
    const text = prose(read(file))
    for (const [pattern, what] of LEGACY) assert.doesNotMatch(text, pattern, `${file} still uses ${what}`)
  }
})
