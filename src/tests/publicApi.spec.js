import { expect, it } from 'vitest'
import api from '../../index.browser.js'
import { behaviors } from '../../contracts/behaviors.js'
import { apiChanges, checkCoverage, updateReference } from '../../scripts/api-contract.js'

const entry = { type: 'function', signature: '(value)', category: 'Signals' }

it('reports declared API changes independently of export order and grouping', () => {
  const base = { keep: entry, remove: entry, edit: entry }
  const next = { edit: { ...entry, signature: '(value, options)' }, add: entry, keep: { ...entry, category: 'State' } }
  expect(apiChanges(base, next)).toEqual([
    '+ add(value)', '~ edit(value) → edit(value, options)', '- remove(value)'
  ])
  expect(apiChanges(base, { ...base, keep: { ...entry, type: 'object' } })).toEqual([
    '~ keep(value) [function → object]'
  ])
})

it('requires a callable behavior check for each export and rejects stale checks', () => {
  const api = { signal: entry }
  const signal = () => {}
  expect(() => checkCoverage(api, {})).toThrow(/signal/)
  expect(() => checkCoverage(api, { signal: true })).toThrow(/signal/)
  expect(() => checkCoverage(api, { signal, extra: signal })).toThrow(/extra/)
  expect(() => checkCoverage(api, { signal })).not.toThrow()
})

it('regenerates only the public reference and fails if its boundaries disappear', () => {
  const doc = 'Intro\n## Public Exports\n\nstale\n\n## Maintaining HookTML\nKeep me'
  const next = updateReference(doc, { signal: entry })
  expect(next).toContain('`signal(value)`')
  expect(next).not.toContain('stale')
  expect(next.endsWith('## Maintaining HookTML\nKeep me')).toBe(true)
  expect(updateReference(next, { signal: entry })).toBe(next)
  expect(() => updateReference('No headings', {})).toThrow()
})

// A callable placeholder would satisfy the coverage list but prove nothing.
// The packed tests separately require these same checks to pass on real exports.
it.each(Object.keys(behaviors))('the %s contract rejects a no-op implementation', async name => {
  const el = document.createElement('div')
  document.body.append(el)
  try {
    const broken = { ...api, [name]: () => {} }
    await expect(async () => behaviors[name](broken, el)).rejects.toThrow()
  } finally {
    el.remove()
  }
})
