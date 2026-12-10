#!/usr/bin/env bash
# Tavily's brand guard (Principle 4.5, repository-style).
#
# The plugin is host-neutral: no tracked or not-yet-added file names another product. The pattern is assembled from
# fragments, so this file holds no banned name itself and needs no exemption: it passes the same check it runs.
#
#   scripts/check-brand.sh              check the tree
#   scripts/check-brand.sh --self-test  prove the check fails on a planted name and on a path, and passes an ordinary
#                                       word that ends in the same letters
#
# `dist/` is skipped because it is the contract's bundled code, not this plugin's text; the contract's own release
# removes its default brand constant. The lockfile is history. Only the binary font files (`*.woff2`) are assets; their
# `ATTRIBUTION.md` and `OFL.txt` beside them are text and are scanned.

set -Eeuo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
# "j" and "elly" are one word to the shell, and to grep, but not to a reader of this file.
name_a="jel""ly"
name_b="to""qan"
name_c="ru""ne"
# The first two names are banned anywhere, so a joined or camelCase form fails too. The third is banned at a word edge,
# where an edge is start or end of line, or any byte that is not a letter or a digit, so `prune` and its relatives pass
# while the name itself fails.
banned="${name_a}|${name_b}|(^|[^[:alnum:]])${name_c}s?([^[:alnum:]]|$)"

# Files a scan skips: built output, history and binary font assets. Every text file, the changelog included, is read.
skipped() {
  case "$1" in
    dist/*|node_modules/*|package-lock.json|*.woff2) return 0 ;;
    *) return 1 ;;
  esac
}

# Every tracked file and every file not yet added, as a NUL list.
files() {
  git -C "$repo_root" ls-files -z --cached --others --exclude-standard
}

# Prints every occurrence in the tree, as `path:line:text`, and returns 1 when there is one. The path is checked before
# the content, so a file named after a product fails as plainly as a line of code.
scan() {
  local path found=0
  while IFS= read -r -d '' path; do
    skipped "$path" && continue
    if printf '%s' "$path" | grep -q -i -E -- "$banned"; then
      printf '%s: the path names another product\n' "$path"
      found=1
    fi
    [ -f "$repo_root/$path" ] || continue
    if grep -a -q -i -E -- "$banned" "$repo_root/$path" 2>/dev/null; then
      grep -a -n -i -E -- "$banned" "$repo_root/$path" | sed "s|^|$path:|" >&2
      found=1
    fi
  done < <(files)
  return "$found"
}

# Proves the check fails on planted names, a joined name and a path naming a product, and passes an ordinary word.
self_test() {
  if ! scan >/dev/null 2>&1; then
    printf 'check-brand: --self-test needs a clean tree; this tree already fails\n' >&2
    return 1
  fi
  local plant="$repo_root/.check-brand-plant.$$" status=0
  trap 'rm -rf -- "$plant"' EXIT
  mkdir -p -- "$plant/${name_c}"
  printf 'nothing here names a product\n' >"$plant/${name_c}/notes.md"
  if scan >/dev/null 2>&1; then
    printf 'check-brand: a path naming a product passed the check\n' >&2
    status=1
  fi
  rm -rf -- "$plant/${name_c}"
  printf 'a name that must fail the check: %s\n' "$name_a" >"$plant/name.txt"
  if scan >/dev/null 2>&1; then
    printf 'check-brand: a planted name passed the check\n' >&2
    status=1
  fi
  rm -f -- "$plant/name.txt"
  printf 'a second name that must fail the check: %s\n' "$name_b" >"$plant/name.txt"
  if scan >/dev/null 2>&1; then
    printf 'check-brand: the second planted name passed the check\n' >&2
    status=1
  fi
  rm -f -- "$plant/name.txt"
  printf 'a joined name that must fail the check: hey%s\n' "$name_a" >"$plant/joined.txt"
  if scan >/dev/null 2>&1; then
    printf 'check-brand: a joined name passed the check\n' >&2
    status=1
  fi
  rm -f -- "$plant/joined.txt"
  printf 'prune the stale frames, and prune them again\n' >"$plant/clean.txt"
  if ! scan >/dev/null 2>&1; then
    printf 'check-brand: an ordinary word failed the check\n' >&2
    status=1
  fi
  rm -rf -- "$plant"
  trap - EXIT
  [ "$status" -eq 0 ] && printf 'check-brand: --self-test passed\n'
  return "$status"
}

case "${1:-}" in
  "")
    count=0
    while IFS= read -r -d '' path; do
      skipped "$path" || count=$((count + 1))
    done < <(files)
    if scan; then
      printf 'check-brand: ok: %s files name no other product\n' "$count"
    else
      printf '\ncheck-brand: the file(s) above name another product.\n' >&2
      printf 'Use neutral wording; no file in this repository names another product.\n' >&2
      exit 1
    fi
    ;;
  --self-test)
    self_test
    ;;
  -h | --help)
    sed -n '/^# Tavily.s brand guard/,/^# `ATTRIBUTION.md`/p' "$0" | sed 's/^# \{0,1\}//'
    ;;
  *)
    printf 'check-brand: unknown argument: %s (see --help)\n' "$1" >&2
    exit 2
    ;;
esac
