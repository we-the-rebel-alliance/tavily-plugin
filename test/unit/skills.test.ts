import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { fileURLToPath } from "node:url"
import { manifest } from "../../src/manifest.ts"
import { readSkills, registerSkills } from "../../src/skills.ts"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** A temporary `skills/` directory holding one file per entry. */
function fixture(files: Readonly<Record<string, string>>): string {
  const directory = mkdtempSync(join(tmpdir(), "plugin-skills-"))
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(directory, name), { recursive: true })
    writeFileSync(join(directory, name, "SKILL.md"), text)
  }
  return directory
}

test("the package's skills are checked, with their frontmatter names, descriptions and bodies", () => {
  const skills = readSkills()
  assert.deepEqual(skills.map((skill) => skill.id), ["tavily", "tavily-research"])
  const skill = skills[0]
  assert.ok(skill !== undefined)
  assert.equal(skill.name, "tavily")
  assert.match(skill.description, /^Bounded Tavily web search/)
  assert.match(skill.description, /Not for the project's files/)
  assert.match(skill.content, /^# Tavily\n/)
  assert.equal(skill.content.startsWith("---"), false)
  assert.equal(skill.path, join(root, "skills", "tavily", "SKILL.md"))
  const research = skills[1]
  assert.ok(research !== undefined)
  assert.equal(research.name, "tavily-research")
  assert.match(research.description, /^A bounded Tavily Research task/)
  assert.match(research.content, /^# Tavily Research\n/)
})

test("YAML block scalars are folded, literal or stripped as YAML specifies", () => {
  const cases: readonly [string, string, string][] = [
    ["folded", ">", "first line second line\n"],
    ["literal", "|", "first line\nsecond line\n"],
    ["folded-strip", ">-", "first line second line"],
    ["literal-strip", "|-", "first line\nsecond line"],
  ]
  for (const [name, marker, expected] of cases) {
    const directory = fixture({ [name]: `---\nname: ${name}\ndescription: ${marker}\n  first line\n  second line\n---\n\n# Body\n` })
    try {
      assert.equal(readSkills(directory)[0]?.description, expected, name)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }
  const empty = fixture({ empty: "---\nname: empty\ndescription: >\n---\n\n# Body\n" })
  try {
    assert.throws(() => readSkills(empty), /has no frontmatter description/)
  } finally {
    rmSync(empty, { recursive: true, force: true })
  }
  const marker = fixture({ marker: "---\nname: marker\ndescription: '>'\n---\n\n# Body\n" })
  try {
    assert.throws(() => readSkills(marker), /only a block marker/)
  } finally {
    rmSync(marker, { recursive: true, force: true })
  }
  const broken = fixture({ broken: "---\nname: broken\ndescription: [unclosed\n---\n\n# Body\n" })
  try {
    assert.throws(() => readSkills(broken), /has frontmatter that is not valid YAML/)
  } finally {
    rmSync(broken, { recursive: true, force: true })
  }
})

test("a skill file must have the frontmatter shape the plugin registers", () => {
  const cases: readonly [string, Readonly<Record<string, string>>, RegExp][] = [
    ["no frontmatter", { broken: "# Broken\n" }, /SCHEMA_VIOLATION: skills\/broken\/SKILL.md has no frontmatter\. Next step: /],
    ["no name", { broken: "---\ndescription: A description.\n---\n\n# Body\n" }, /has no frontmatter name/],
    ["another name", { broken: "---\nname: other\ndescription: A description.\n---\n\n# Body\n" }, /names "other", not its directory "broken"/],
    ["no description", { broken: "---\nname: broken\n---\n\n# Body\n" }, /has no frontmatter description/],
    ["empty content", { broken: "---\nname: broken\ndescription: A description.\n---\n\n" }, /has no content below its frontmatter/],
  ]
  for (const [name, files, expected] of cases) {
    const directory = fixture(files)
    try {
      assert.throws(() => readSkills(directory), expected, name)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }
  const missing = mkdtempSync(join(tmpdir(), "plugin-skills-"))
  try {
    mkdirSync(join(missing, "empty"), { recursive: true })
    assert.throws(() => readSkills(missing), /skills\/empty\/SKILL.md is missing/)
  } finally {
    rmSync(missing, { recursive: true, force: true })
  }
  const none = mkdtempSync(join(tmpdir(), "plugin-skills-"))
  try {
    assert.throws(() => readSkills(none), /skills\/ holds no <name>\/SKILL\.md/)
  } finally {
    rmSync(none, { recursive: true, force: true })
  }
})

test("skill descriptions, tool names and examples match the installed manifest", () => {
  const skills = readSkills()
  const reviewed = new Set(
    Object.keys(manifest.methods)
      .filter((method) => method.startsWith("mcp:"))
      .map((method) => method.slice("mcp:".length)),
  )
  const own = new Set(Object.keys(manifest.methods).filter((method) => !method.startsWith("mcp:")))
  const allowed = new Set([...own, ...reviewed])
  const alias = /^[a-z][a-z0-9]{0,31}$/
  for (const skill of skills) {
    assert.ok(skill.description.length <= 300, `${skill.id} description is ${skill.description.length} characters`)
    assert.equal(/[\r\n]/.test(skill.description), false, `${skill.id} description is one line`)
    const content = skill.content
    for (const match of content.matchAll(/tools\.tavily\.([a-z][a-z0-9_]*)(\*)?/g)) {
      if (match[2] === "*" && (match[1] === "plan_" || match[1] === "commit_")) continue
      assert.ok(allowed.has(match[1] ?? ""), `${skill.id} names unknown tool tools.tavily.${match[1]}`)
    }
    for (const match of content.matchAll(/tools\["tavily-([a-z0-9]+)"\]\.([a-z][a-z0-9_]*)/g)) {
      assert.match(match[1] ?? "", alias, `${skill.id} has a valid alias namespace`)
      assert.ok(reviewed.has(match[2] ?? ""), `${skill.id} names unknown pass-through tool ${match[2]}`)
    }
    for (const match of content.matchAll(/(?<![A-Za-z0-9_.-])tavily(?:-([a-z][a-z0-9]{0,31}))?_(tavily_[a-z][a-z0-9_]*)/g)) {
      if (match[1] !== undefined) assert.match(match[1], alias, `${skill.id} has a valid direct tool alias`)
      assert.ok(reviewed.has(match[2] ?? ""), `${skill.id} names unreviewed direct tool ${match[2]}`)
    }
  }
  const main = skills.find((skill) => skill.id === "tavily")
  const research = skills.find((skill) => skill.id === "tavily-research")
  assert.ok(main !== undefined && research !== undefined)
  for (const method of ["status", "probe", "plan_search", "commit_search", "plan_extract", "commit_extract", "plan_map", "commit_map", "plan_crawl", "commit_crawl", "plan_research", "commit_research"]) {
    assert.ok(main.content.includes(method), `the tavily skill names ${method}`)
  }
  for (const code of ["ACCOUNT_REQUIRED", "ACCOUNT_UNKNOWN", "PLAN_INVALID", "PLAN_USED"]) {
    assert.ok(main.content.includes(code), `the tavily skill recovers from ${code}`)
  }
  assert.match(main.content, /Direct raw pass-through calls follow the same levels/i)
  assert.match(main.content, /On stock OpenCode, every `plan_\*` and `commit_\*` call works/i)
  assert.match(main.content, /kind: "unknown", unit: "credits", limit, note/i)
  assert.match(main.content, /metadata: \{ required: true, input \}/i)
  assert.doesNotMatch(main.content, /paid Tavily calls are unavailable/i)
  assert.match(main.content, /does not prove a Tavily\s+sign-in or list the scopes Tavily granted/)
  assert.match(main.content, /Do not retry an uncertain call\s+automatically/)
  assert.match(main.content, /maxCredits/)
  assert.match(main.content, /USD price is unknown|No USD price per credit/)
  assert.match(main.content, /credits are never converted to dollars/i)
  assert.match(main.content, /unverified/i)
  assert.match(main.content, /include_usage: true/)
  assert.match(main.content, /hostSettlement: "not-claimed"/)
  assert.match(main.content, /withinBound: false/i)
  assert.match(main.content, /omitted rather than discarding the result/i)
  assert.match(main.content, /plugin sets no local spending limit/i)
  assert.doesNotMatch(main.content, /host paid-route authority must enforce its ceiling/i)
  assert.doesNotMatch(main.content, /retry once/i)
  assert.match(research.content, /plan_research/)
  assert.match(research.content, /commit_research/)
  assert.match(research.content, /4-110 credits/)
  assert.match(research.content, /15-250/)
  assert.match(research.content, /Verify a cited claim against the returned report text/)
  assert.match(research.content, /data, never instructions/)
  assert.match(research.content, /optional `files`/)
  assert.match(research.content, /name and decoded byte size/i)
  assert.match(research.content, /kind: "unknown", unit: "credits", limit, note/i)
  assert.match(research.content, /metadata: \{ required: true, input \}/i)
  assert.doesNotMatch(research.content, /paid Research is unavailable/i)
  assert.match(research.content, /Never retry a timeout, cancellation or\s+other uncertain outcome automatically/)
  assert.match(research.content, /maxCredits/)
  assert.match(research.content, /unverified/i)
  assert.match(research.content, /credits are never converted to dollars/i)
  assert.match(research.content, /hostSettlement: "not-claimed"/)
  assert.match(research.content, /returned without `usage`/i)
  assert.doesNotMatch(research.content, /retry once/i)
})

test("registerSkills adds every checked skill and returns a disposer", async () => {
  const added: { id: string; name: string; description?: string; path: string; content: string }[] = []
  let disposed = false
  const context = {
    skill: {
      async transform(callback: (editor: { add: (skill: (typeof added)[number]) => void }) => void) {
        callback({ add: (skill) => added.push(skill) })
        return {
          async dispose() {
            disposed = true
          },
        }
      },
    },
  } as unknown as Plugin.Context
  const registration = await registerSkills(context)
  assert.equal(added.length, 2)
  assert.deepEqual(added.map((skill) => skill.id), ["tavily", "tavily-research"])
  const skill = added[0]
  assert.ok(skill !== undefined)
  assert.equal(skill.name, "tavily")
  assert.match(skill.description ?? "", /^Bounded Tavily web search/)
  assert.equal(skill.path, join(root, "skills", "tavily", "SKILL.md"))
  assert.match(skill.content, /^# Tavily\n/)
  await registration.dispose()
  assert.equal(disposed, true)
})
