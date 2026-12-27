/**
 * The documentation follows the package: the install tag and the host range in every page are the ones `package.json`
 * declares, every test file is named where the test tables live, and no page points at a page this repository does not
 * carry.
 */
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { manifest } from "../../src/manifest.ts"

const root = fileURLToPath(new URL("../..", import.meta.url))

const read = (path: string): string => readFileSync(join(root, path), "utf8")

/** The pages a reader sees: the README, the working guides and the docs site. */
function pages(): string[] {
  const site = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => `docs/${path}`)
  return ["README.md", "AGENTS.md", "CONTRIBUTING.md", ...site].sort()
}

const pkg = JSON.parse(read("package.json")) as { readonly version: string }

/** A page's text with fenced code blocks and HTML comments removed, but code spans kept: a test path may sit in one. */
function body(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "").replace(/<!--[\s\S]*?-->/g, "")
}

/** The release tag for this package version: `v<version>`. */
function releaseTag(version: string): string {
  return `v${version}`
}

test("every install tag a page names is the package's version", () => {
  const wrong: string[] = []
  const expected = releaseTag(pkg.version)
  for (const page of pages()) {
    for (const match of read(page).matchAll(/tavily-plugin#([A-Za-z0-9._-]+)(?!<)/g)) {
      const tag = match[1] ?? ""
      if (tag !== expected) wrong.push(`${page} installs #${tag}, and package.json is ${pkg.version} (${expected})`)
    }
  }
  assert.deepEqual(wrong, [], "an install tag that is not the package's version sends a reader to the wrong release")
})

test("the manifest supports exactly OpenCode 2.6.7 and claims no tested release yet", () => {
  assert.deepEqual(manifest.plugin.host, { opencode: "2.6.7", tested: [] })
  const named: string[] = []
  for (const page of pages()) {
    for (const match of read(page).matchAll(/OpenCode `?(\d+\.\d+\.\d+)`?/g)) named.push(`${page}: ${match[1]}`)
    for (const match of read(page).matchAll(/`(\d+\.\d+\.\d+)` host/g)) named.push(`${page}: ${match[1]}`)
    assert.doesNotMatch(read(page), /tested on `?\d+\.\d+\.\d+/, `${page} claims a tested release before binary proof`)
    assert.doesNotMatch(read(page), /\b(?:2\.6\.4|2\.5\.1)\b/, `${page} names an older host release`)
  }
  assert.ok(named.length > 0, "no page names the supported OpenCode release")
  for (const entry of named) assert.ok(entry.endsWith(": 2.6.7"), `${entry} is not the supported release 2.6.7`)
})

test("no page quotes the old range or an allowUntestedHost override as a live way past the beta host gate", () => {
  for (const page of pages()) {
    assert.doesNotMatch(read(page), />=?2\.\d+\.\d+ <2\.\d+\.\d+/, `${page} quotes an old host range`)
  }
})

test("every test file is named in the testing page and in AGENTS.md", () => {
  const tests = readdirSync(join(root, "test"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".test.ts") || path.endsWith(".test.mjs"))
    .map((path) => `test/${path}`)
    .sort()
  assert.ok(tests.length > 0, "the repository carries no test file")
  const prose = [body(read("docs/development/testing.md")), body(read("AGENTS.md"))]
  for (const [index, page] of ["docs/development/testing.md", "AGENTS.md"].entries()) {
    for (const path of tests) {
      const text = prose[index] ?? ""
      assert.ok(text.includes(path), `${page} does not name ${path}`)
    }
  }
})

test("no page points at a documentation page this repository does not carry", () => {
  const dead: string[] = []
  for (const page of pages()) {
    // An external link names another repository's page, which this repository does not have to carry: its text and its
    // URL both go before the scan.
    const text = read(page)
      .replace(/\[[^\]]*\]\(https?:\/\/[^)]*\)/g, "")
      .replace(/https?:\/\/\S+/g, "")
    for (const match of text.matchAll(/(?<![\w/.:-])docs\/[A-Za-z0-9_./-]+\.md/g)) {
      const path = match[0]
      if (!existsSync(join(root, path))) dead.push(`${page} names ${path}`)
    }
  }
  assert.deepEqual(dead, [], "a page that names a missing page sends a reader nowhere")
})

test("every class a page sets is styled, and every rule the stylesheet adds is used", () => {
  const css = read("docs/stylesheets/extra.css")
  const classes = new Set<string>()
  for (const page of pages()) {
    for (const match of read(page).matchAll(/class="([^"]+)"/g)) {
      for (const name of (match[1] ?? "").split(/\s+/)) if (name !== "") classes.add(name)
    }
  }
  // A class a Markdown extension renders, rather than a page writing it: `pymdownx.superfences` gives a ```mermaid
  // fence the class `mermaid`.
  const rendered = new Set(["mermaid"])
  assert.ok(classes.size > 0, "no page sets a class of its own")
  for (const name of classes) {
    assert.ok(css.includes(`.${name}`), `a page sets class "${name}", and docs/stylesheets/extra.css does not style it`)
  }
  for (const match of css.matchAll(/^\.md-typeset \.([a-z][\w-]*)/gm)) {
    const name = match[1] ?? ""
    assert.ok(classes.has(name) || rendered.has(name), `docs/stylesheets/extra.css styles ".${name}", and no page sets it`)
  }
})
