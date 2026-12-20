import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { apiChanges, contract, updateReference } from './api-contract.js'

const [mode, base = 'origin/main'] = process.argv.slice(2)
if (mode === '--diff') {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
  const path = 'contracts/public-api.json'
  const hasManifest = git('ls-tree', '--name-only', base, '--', path).trim() === path
  let previous
  if (hasManifest) {
    previous = JSON.parse(git('show', base + ':' + path))
  } else {
    // The first guardrails PR predates the manifest. Only names are comparable.
    const doc = git('show', base + ':AGENTS.md')
    const line = doc.match(/^## Public Exports\n\n(.+)$/m)?.[1]
    const names = line?.match(/`\w+`/g)?.map(name => name.slice(1, -1))
    assert.ok(names?.length, 'Cannot establish the base API from AGENTS.md')
    previous = Object.fromEntries(names.map(name => [name, { type: 'function', signature: '' }]))
  }
  const current = hasManifest ? contract : Object.fromEntries(
    Object.keys(contract).map(name => [name, { type: 'function', signature: '' }]))
  const changes = apiChanges(previous, current)
  const title = hasManifest ? 'Public API changes' : 'Public API changes (initial names only)'
  const result = changes.length
    ? 'Maintainer approval required.\n\n```diff\n' + changes.join('\n') + '\n```'
    : 'No changes detected.'
  const report = `## ${title}\n\n${result}\n`
  console.log(report)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
} else {
  assert.ok(mode === '--write' || mode === '--check')
  const doc = readFileSync('AGENTS.md', 'utf8')
  const updated = updateReference(doc, contract)
  if (mode === '--write') writeFileSync('AGENTS.md', updated)
  else assert.ok(doc === updated, 'Public Exports is stale. Run yarn api:docs and commit AGENTS.md.')
}
