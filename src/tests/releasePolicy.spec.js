// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { checkPacked, classify } from '../../scripts/release-policy.mjs'

let repo, release
const pkg = { name: 'hooktml', version: '0.7.0', scripts: { build: 'build' }, exports: { browser: './a.js', default: './b.js' } }
const log = '## [0.7.0] - 2026-08-28\n\n- Previous release\n'
const notes = '## [0.7.1] - 2026-12-20\n\n- Fix runtime behavior\n\n' + log
const tests = { 'src/tests/change.spec.js': 'test' }
const runtime = { 'src/core/runtime.js': 'changed' }
const bump = { 'package.json': { ...pkg, version: '0.7.1' }, 'CHANGELOG.md': notes }

function git(...args) {
  return execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, encoding: 'utf8' }).trim()
}

// Each candidate starts at a specific commit in this disposable repository.
function commit(files, base = release) {
  if (base) git('checkout', '-q', '--detach', base)
  for (const [name, value] of Object.entries(files)) {
    const path = join(repo, name)
    mkdirSync(dirname(path), { recursive: true })
    if (value === null) rmSync(path)
    else writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
  }
  git('add', '-A')
  git('commit', '-qm', 'fixture')
  return git('rev-parse', 'HEAD')
}

beforeAll(() => {
  mkdirSync('.context/tmp', { recursive: true })
  repo = mkdtempSync('.context/tmp/release-policy-')
  git('init', '-q')
  release = commit({ 'package.json': pkg, 'CHANGELOG.md': log, 'src/core/runtime.js': 'original',
    'README.md': 'docs', 'src/tests/old.spec.js': 'old' })
  git('tag', 'v0.7.0', release)
})
afterAll(() => { if (repo) rmSync(repo, { recursive: true }) })

it('admits only maintenance across both the tag and proposed change', () => {
  const base = commit({ 'README.md': 'deferred' })
  const head = commit({ ...tests, 'src/tests/old.spec.js': null, 'contracts/behaviors.js': 'check',
    'package.json': { ...pkg, scripts: { ...pkg.scripts, 'api:docs': 'node scripts/public-api.js --write' } }
  }, base)
  expect(classify(base, head, repo)).toMatchObject({ kind: 'maintenance', tag: 'v0.7.0' })
})

it.each([
  ['runtime alone', runtime],
  ['test and version notes without a bump', { ...tests, 'CHANGELOG.md': notes }],
  ['mixed test and runtime', { ...tests, ...runtime }],
  ['runtime moved to tests', { 'src/core/runtime.js': null, 'src/tests/moved.spec.js': 'original' }],
  ['unknown test helper', { 'src/tests/payload.js': 'hidden' }],
  ['unknown skill payload', { 'skills/hooktml/run.js': 'hidden' }],
  ['unreviewed workflow', { '.github/workflows/other.yml': 'job' }],
  ['publisher', { '.github/workflows/publish.yml': 'job' }],
  ['lockfile', { 'yarn.lock': 'changes' }],
  ['unknown path even with a bump', { ...bump, 'unknown.js': 'unknown' }]
])('rejects %s', (_, changes) => {
  expect(() => classify(release, commit(changes), repo)).toThrow(/path|release required/i)
})

it.each([
  ['build', { scripts: { build: 'changed' } }],
  ['verify command', { scripts: { ...pkg.scripts, verify: 'true' } }],
  ['lifecycle', { scripts: { ...pkg.scripts, preinstall: 'run' } }],
  ['exports order', { exports: { default: './b.js', browser: './a.js' } }],
  ['files', { files: ['extra'] }],
  ['dependencies', { dependencies: { extra: '*' } }]
])('rejects a disguised package change to %s', (_, changes) => {
  const head = commit({ ...tests, 'package.json': { ...pkg, ...changes } })
  expect(() => classify(release, head, repo)).toThrow(/package.json/)
})

it('rejects a symlink disguised as documentation', () => {
  git('checkout', '-q', '--detach', release)
  rmSync(join(repo, 'README.md'))
  symlinkSync('src/core/runtime.js', join(repo, 'README.md'))
  git('add', 'README.md')
  git('commit', '-qm', 'symlink')
  expect(() => classify(release, 'HEAD', repo)).toThrow(/file mode/)
})

it('rejects cumulative runtime drift even when the latest diff is only tests', () => {
  const base = commit(runtime)
  expect(() => classify(base, commit(tests, base), repo)).toThrow(/runtime.js/)
})

it('rejects cumulative package drift', () => {
  const base = commit({ 'package.json': { ...pkg, main: 'other.js' } })
  expect(() => classify(base, commit(tests, base), repo)).toThrow(/package.json/)
})

it('requires an existing, ancestral release tag with matching package version', () => {
  const head = commit(tests)
  const mismatch = commit(bump)
  try {
    git('tag', '-d', 'v0.7.0')
    expect(() => classify(release, head, repo)).toThrow(/v0.7.0/)
    git('tag', 'v0.7.0', head)
    expect(() => classify(release, head, repo)).toThrow(/ancestor/)
    git('tag', '-f', 'v0.7.0', mismatch)
    const base = commit({ 'package.json': pkg }, mismatch)
    expect(() => classify(base, commit(tests, base), repo)).toThrow(/tag version/)
  } finally {
    git('tag', '-f', 'v0.7.0', release)
  }
})

it('accepts a higher version with a new dated changelog entry and runtime changes', () => {
  expect(classify(release, commit({ ...runtime, ...bump }), repo).kind).toBe('release')
})

it.each([
  ['downgrade', { 'package.json': { ...pkg, version: '0.6.9' } }],
  ['invalid version', { 'package.json': { ...pkg, version: '0.7.01' } }],
  ['impossible date', { ...bump, 'CHANGELOG.md': notes.replace('12-20', '02-30') }],
  ['missing heading', { ...bump, 'CHANGELOG.md': log }],
  ['duplicate heading', { ...bump, 'CHANGELOG.md': notes + notes }],
  ['no notes', { ...bump, 'CHANGELOG.md': '## [0.7.1] - 2026-12-20\n' + log }],
  ['wrong version', { ...bump, 'CHANGELOG.md': notes.replace('0.7.1', '0.7.10') }]
])('rejects release with %s', (_, changes) => {
  expect(() => classify(release, commit(changes), repo)).toThrow(/version|changelog/i)
})

it('requires a fresh changelog heading even if the candidate replaces the old notes', () => {
  // tag a fixture with a pre-existing entry for the next version
  const base = commit({ 'CHANGELOG.md': notes })
  try {
    git('tag', '-f', 'v0.7.0', base)
    const head = commit({ ...bump, 'CHANGELOG.md': notes.replace('Fix runtime behavior', 'New notes') }, base)
    expect(() => classify(base, head, repo)).toThrow(/already exists/)
  } finally {
    git('tag', '-f', 'v0.7.0', release)
  }
})

it('refuses an already tagged release version', () => {
  const head = commit(bump)
  git('tag', 'v0.7.1', head)
  try {
    expect(() => classify(release, head, repo)).toThrow(/already tagged/)
  } finally {
    git('tag', '-d', 'v0.7.1')
  }
})

it('rejects a missing base commit and a malformed manifest', () => {
  expect(() => classify('missing-base', release, repo)).toThrow()
  const head = commit({ 'package.json': '{' })
  expect(() => classify(release, head, repo)).toThrow()
})

it('checks the packed runtime, including generated output, even when sources match', () => {
  const original = {
    'README.md': 'old', 'package.json': JSON.stringify(pkg),
    'index.js': 'entry', 'dist/hooktml.min.js': 'bundle'
  }
  const next = { ...original, 'README.md': 'deferred' }
  const artifact = files => ({
    files: Object.keys(files).map(path => ({ path, mode: 420 })),
    read: path => Buffer.from(files[path])
  })
  const check = files => checkPacked(artifact(original), artifact(files))
  expect(() => check(next)).not.toThrow()
  expect(() => check({ ...next, 'dist/hooktml.min.js': 'changed' })).toThrow(/hooktml.min.js/)
  expect(() => check({ ...next, 'hidden.js': 'extra' })).toThrow()
  expect(() => check({ ...next, 'package.json': JSON.stringify({ ...pkg, main: 'other' }) })).toThrow()
  delete next['index.js']
  expect(() => check(next)).toThrow()
})
