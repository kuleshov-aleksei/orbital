#!/usr/bin/env node
// Lines of code over the life of the repository, for the "How Orbital was
// built" slide of Orbital Wrapped (`make dev-stats`). Counts the last commit
// of every week and HEAD with cloc, straight from git: the working tree is
// not touched. The result is committed, because Docker builds have no history.
//
// Needs cloc >= 1.98 (sudo apt-get install cloc) and the full git history.
import { execFile, execFileSync } from "node:child_process"
import { writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const run = promisify(execFile)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const OUT = join(ROOT, "frontend/src/components/wrapped/devStats.json")

// cloc language -> band of the graph, bottom to top. Languages not listed
// (Markdown, JSON, YAML, SVG, ...) are not code and are left out.
const BANDS = ["Go", "TypeScript", "Vue", "Rust", "Other"]
const LANGUAGES = {
  Go: "Go",
  TypeScript: "TypeScript",
  "Vuejs Component": "Vue",
  Rust: "Rust",
  ...Object.fromEntries(
    [
      ...["JavaScript", "Java", "Kotlin", "Python", "C", "C++", "C/C++ Header", "GDScript", "GLSL"],
      ...["CSS", "SCSS", "HTML", "SQL", "make", "Dockerfile"],
      ...["Bourne Shell", "Bourne Again Shell", "PowerShell", "DOS Batch"],
    ].map((name) => [name, "Other"]),
  ),
}
// Vendored or generated.
const SKIP_DIRS = "(^|/)(node_modules|vendor|patches|testdata|dist)(/|$)"
const SKIP_FILES = "^gradlew"

const git = (...args) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }).trim()

if (git("rev-parse", "--is-shallow-repository") === "true") {
  console.error("dev-stats: this clone is shallow, run `git fetch --unshallow` first")
  process.exit(2)
}
try {
  execFileSync("cloc", ["--version"], { stdio: "ignore" })
} catch {
  console.error("dev-stats: cloc is required (sudo apt-get install cloc)")
  process.exit(2)
}

// Newest first, so the first commit met in a week is that week's last.
const weeks = new Map()
for (const line of git("log", "--first-parent", "--format=%H %cs", "HEAD").split("\n")) {
  const [sha, date] = line.split(" ")
  const week = Math.floor((Date.parse(date) / 86_400_000 + 3) / 7) // Monday to Sunday
  if (!weeks.has(week)) weeks.set(week, { sha, date })
}
const samples = [...weeks.values()].reverse()

async function count({ sha, date }) {
  const args = ["--git", sha, "--json", "--quiet", "--fullpath"]
  args.push(`--not-match-d=${SKIP_DIRS}`, `--not-match-f=${SKIP_FILES}`)
  const { stdout } = await run("cloc", args, { cwd: ROOT, maxBuffer: 1 << 26 })
  const lines = Object.fromEntries(BANDS.map((band) => [band, 0]))
  for (const [language, stat] of Object.entries(stdout.trim() ? JSON.parse(stdout) : {})) {
    if (LANGUAGES[language]) lines[LANGUAGES[language]] += stat.code
  }
  return { date, lines: BANDS.map((band) => lines[band]) }
}

const points = new Array(samples.length)
let next = 0
await Promise.all(
  Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    while (next < samples.length) {
      const i = next++
      points[i] = await count(samples[i])
    }
  }),
)

const stats = {
  first_commit: git("log", "--reverse", "--format=%cs", "HEAD").split("\n")[0],
  as_of: samples.at(-1).date,
  commits: Number(git("rev-list", "--count", "HEAD")),
  releases: git("tag", "--merged", "HEAD")
    .split("\n")
    .filter((tag) => /^v?\d+\.\d+\.\d+$/.test(tag)).length,
  languages: BANDS,
  points,
}
writeFileSync(OUT, `${JSON.stringify(stats, null, 2)}\n`)
const sum = points.at(-1).lines.reduce((a, b) => a + b, 0)
console.log(`dev-stats: ${points.length} weeks, ${sum} lines at ${stats.as_of} -> ${OUT}`)
