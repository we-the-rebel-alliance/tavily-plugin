/**
 * The lockfile's advisory floor: what `npm ci` installs must be past GHSA-ghv9-86vm-4v8m.
 *
 * cross-spawn 7.0.0 to 7.0.6 carries GHSA-ghv9-86vm-4v8m (CVE-2026-137199, command injection on Windows when spawning
 * batch files). 7.1.0 is the first release past it. The test reads the committed lockfile rather than an audit, so an
 * advisory cannot be ignored or allow-listed, and a resolution that falls back fails the gate.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

const read = <T>(path: string): T => JSON.parse(readFileSync(join(root, path), "utf8")) as T

interface Lockfile {
  readonly packages?: Readonly<Record<string, { readonly version?: string }>>
}

interface Package {
  readonly overrides?: Readonly<Record<string, string>>
}

/** A version as three numbers, so a floor compares without a dependency of its own. */
function version(text: string): readonly [number, number, number] {
  const [major = 0, minor = 0, patch = 0] = text.split(".").map((part) => Number.parseInt(part, 10))
  return [major, minor, patch]
}

/** Whether `candidate` is at or above `floor`. */
function atLeast(candidate: string, floor: string): boolean {
  const left = version(candidate)
  const right = version(floor)
  for (const at of [0, 1, 2] as const) {
    if (left[at] !== right[at]) return left[at] > right[at]
  }
  return true
}

/** Every lockfile entry whose package is `name`, with the path npm keyed it by. */
function entries(lockfile: Lockfile, name: string): { readonly path: string; readonly version: string }[] {
  return Object.entries(lockfile.packages ?? {}).flatMap(([path, entry]) => {
    const settled = path.split("node_modules/").pop() ?? ""
    return settled === name && entry.version !== undefined ? [{ path, version: entry.version }] : []
  })
}

test("the lockfile resolves no cross-spawn below 7.1.0, the first release past GHSA-ghv9-86vm-4v8m", () => {
  const found = entries(read<Lockfile>("package-lock.json"), "cross-spawn")
  assert.ok(found.length > 0, "the lockfile resolves cross-spawn at all")
  const below = found.filter((entry) => !atLeast(entry.version, "7.1.0")).map((entry) => `${entry.path} resolves ${entry.version}`)
  assert.deepEqual(below, [], "every cross-spawn entry is 7.1.0 or later")
})

test("the manifest holds cross-spawn at 7.1.2 with an override, because a dependency pins 7.0.6 exactly", () => {
  const pkg = read<Package>("package.json")
  assert.equal(pkg.overrides?.["cross-spawn"], "7.1.2", "package.json carries the cross-spawn override")
})
