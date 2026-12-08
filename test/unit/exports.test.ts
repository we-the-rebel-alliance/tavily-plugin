/**
 * No module exports a name nothing else reads. A name is exported so another file can import it; an export with no
 * reader is dead surface, and a repository that keeps one teaches the next reader to keep another.
 */
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** Every source, test and script file, as a path from the repository root. */
function sources(): string[] {
  const found: string[] = []
  for (const directory of ["src", "test", "scripts"]) {
    for (const path of readdirSync(join(root, directory), { recursive: true, encoding: "utf8" })) {
      if (path.endsWith(".ts") || path.endsWith(".mjs")) found.push(join(directory, path))
    }
  }
  return found.sort()
}

/** The names a file exports at its top level. */
function exported(text: string): string[] {
  const pattern = /^export (?:async )?(?:const|function|interface|type|class) ([A-Za-z_][A-Za-z0-9_]*)/gm
  return [...text.matchAll(pattern)].map((match) => match[1] ?? "")
}

test("every exported name is read by a file other than the one that exports it", () => {
  const files = sources()
  const texts = new Map(files.map((file) => [file, readFileSync(join(root, file), "utf8")]))
  const dead: string[] = []
  for (const [file, text] of texts) {
    for (const name of exported(text)) {
      const readers = [...texts].filter(([other, body]) => other !== file && new RegExp(`\\b${name}\\b`).test(body))
      if (readers.length === 0) dead.push(`${file} exports ${name}, which no other file reads`)
    }
  }
  assert.deepEqual(dead, [], "an exported name with no reader is dead surface: un-export it or delete it")
})
