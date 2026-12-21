import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const documentation = new Set([
  'AGENTS.md', 'README.md', 'skills/hooktml/SKILL.md', 'skills/hooktml-migrate-stimulus/SKILL.md'
])
const maintenance = new Set([
  '.github/workflows/pr-check.yml', 'vitest.config.js', 'src/tests/setup.js',
  'contracts/public-api.json', 'contracts/behaviors.js', 'scripts/api-contract.js',
  'scripts/public-api.js', 'scripts/verify-package.js', 'scripts/release-policy.mjs'
])
const release = new Set([
  'CHANGELOG.md', 'yarn.lock', 'index.js', 'index.browser.js', 'index.global.js', 'src/index.js'
])
const verificationScripts = {
  'api:docs': 'node scripts/public-api.js --write',
  'api:diff': 'node scripts/public-api.js --diff',
  verify: 'node scripts/public-api.js --check && vitest run && npm run build && node scripts/verify-package.js'
}

function checkManifest(before, after) {
  // Preserve key order because conditional exports are resolved in declaration order.
  const expected = structuredClone(after)
  for (const [key, command] of Object.entries(verificationScripts)) {
    if (before.scripts[key] === after.scripts[key]) continue
    assert.equal(after.scripts[key], command, `Unapproved package.json script: ${key}`)
    assert.ok(!Object.hasOwn(before.scripts, key), `Cannot replace package.json script: ${key}`)
    delete expected.scripts[key]
  }
  assert.ok(JSON.stringify(before) === JSON.stringify(expected), 'Release required for package.json changes')
}

export function checkPacked(published, candidate) {
  const entries = pkg => pkg.files.map(({ path, mode }) => [path, mode]).sort()
  assert.deepEqual(entries(candidate), entries(published), 'Published file list or permissions changed')
  for (const { path } of published.files) {
    if (documentation.has(path)) continue
    const previous = published.read(path)
    const current = candidate.read(path)
    if (path === 'package.json') checkManifest(JSON.parse(previous), JSON.parse(current))
    else assert.ok(previous.equals(current), `Shipped runtime differs: ${path}`)
  }
}

function checkVersion(version) {
  assert.ok(typeof version === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version),
    'Expected a stable major.minor.patch version')
}

function checkRelease(before, after, oldLog, newLog) {
  const parts = before.split('.')
  const next = after.split('.')
  const changed = parts.findIndex((part, i) => part !== next[i])
  assert.ok(BigInt(next[changed]) > BigInt(parts[changed]), 'Release version must increase')

  const heading = `## [${after}]`
  const lines = newLog.split(/\r?\n/)
  const matches = line => line.startsWith(heading)
  assert.ok(!oldLog.split(/\r?\n/).some(matches), 'Changelog entry already exists on main')
  assert.equal(lines.filter(matches).length, 1, `Changelog must contain one new ${heading}`)
  const index = lines.findIndex(matches)
  const date = lines[index].slice(heading.length)
  assert.match(date, /^ - \d{4}-\d\d-\d\d$/, 'Changelog heading needs a date')
  const day = date.slice(3)
  assert.ok(Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day), 'Invalid changelog date')
  const notes = lines.slice(index + 1).join('\n').split(/^## /m)[0]
  assert.match(notes, /^(?!#)\S.*\w/m, 'Changelog entry needs release notes')
}

function checkPaths(git, from, to, versioned) {
  // Raw NUL-delimited paths include both sides of moves and expose symlinks and mode changes.
  const fields = git('diff', '--raw', '-z', '--no-renames', '--ignore-submodules=none', from, to, '--').split('\0')
  assert.equal(fields.pop(), '')
  for (let i = 0; i < fields.length; i += 2) {
    const path = fields[i + 1]
    const [oldMode, newMode] = fields[i].slice(1).split(' ')
    assert.ok([oldMode, newMode].every(mode => ['000000', '100644'].includes(mode)),
      `Unsupported file mode for path ${path}`)
    if (path === 'package.json' || /^src\/tests\/[\w.-]+\.spec\.js$/.test(path)) continue
    if ((maintenance.has(path) || documentation.has(path)) && newMode === '100644') continue
    if (release.has(path) || /^src\/(core|hooks|utils|components)\/[\w.-]+\.js$/.test(path)) {
      assert.ok(versioned, `Release required for ${path}`)
      continue
    }
    assert.fail(`Unclassified path: ${path}`)
  }
}

export function classify(baseRef, candidateRef, cwd = process.cwd()) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' })
  const resolve = ref => git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim()
  const read = (sha, file) => git('show', sha + ':' + file)
  const manifest = sha => {
    const pkg = JSON.parse(read(sha, 'package.json'))
    assert.equal(pkg.name, 'hooktml', 'Unexpected package.json name')
    checkVersion(pkg.version)
    assert.ok(pkg.scripts && typeof pkg.scripts.build === 'string', 'Invalid package.json scripts')
    return pkg
  }
  const base = resolve(baseRef)
  const candidate = resolve(candidateRef)
  assert.equal(git('merge-base', base, candidate).trim(), base, 'Check the proposed merge tree against its base')
  const before = manifest(base)
  const after = manifest(candidate)
  const tag = 'v' + before.version
  const tagged = resolve('refs/tags/' + tag)
  assert.equal(git('merge-base', tagged, base).trim(), tagged, `${tag} must be an ancestor of main`)
  const published = manifest(tagged)
  assert.equal(published.version, before.version, 'Release tag version mismatch')

  // An innocent-looking last commit must not hide earlier unpublished changes.
  checkPaths(git, tagged, base, false)
  checkManifest(published, before)
  const versioned = before.version !== after.version
  checkPaths(git, base, candidate, versioned)
  if (versioned) {
    checkRelease(before.version, after.version, read(base, 'CHANGELOG.md'), read(candidate, 'CHANGELOG.md'))
    assert.equal(git('tag', '--list', 'v' + after.version).trim(), '', 'Release version already tagged')
  } else {
    checkManifest(before, after)
  }
  return { kind: versioned ? 'release' : 'maintenance', tag, tagged, version: after.version }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = classify(process.argv[2] ?? 'origin/main', process.argv[3] ?? 'HEAD')
  console.log(`${result.kind} ${result.version} against ${result.tag} (${result.tagged})`)
}
