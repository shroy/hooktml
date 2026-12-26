import { afterEach, expect, it, vi } from 'vitest'
import { registerComponent, registerHook, scan, start, useEvents } from '../../index.browser.js'
import { clearHookRegistry } from '../core/hookRegistry.js'
import { initConfig } from '../core/config.js'
import { lifecycleManager } from '../core/initialization.js'
import { expectLoggedError } from './setup.js'

let runtime

afterEach(async () => {
  document.body.replaceChildren()
  await Promise.resolve()
  runtime?.stop()
  runtime = undefined
  clearHookRegistry()
  initConfig()
})

it('initializes a directive before observer delivery even when the component has a cleanup', async () => {
  const component = vi.fn()
  const first = vi.fn()
  const second = vi.fn()
  const cleanup = []
  registerComponent(function Panel() {
    component()
    return () => cleanup.push('component')
  })
  registerHook(function useFirst() {
    first()
    return () => cleanup.push('first')
  })
  registerHook(function useSecond() {
    second()
    return () => cleanup.push('second')
  })

  runtime = start()
  document.body.innerHTML = '<div class="Panel" use-first></div>'
  const el = document.body.firstElementChild
  runtime.scan()
  expect(component).toHaveBeenCalledOnce()
  expect(first).toHaveBeenCalledOnce()
  await Promise.resolve()

  el.setAttribute('use-second', '')
  runtime.scan()
  expect(second).toHaveBeenCalledOnce()
  await Promise.resolve()
  runtime.scan()
  expect(component).toHaveBeenCalledOnce()
  expect(first).toHaveBeenCalledOnce()
  expect(second).toHaveBeenCalledOnce()

  el.remove()
  await Promise.resolve()
  expect(cleanup).toEqual(['component', 'first', 'second'])
})

it('observes a new prefixed directive on an already tracked component without a scan', async () => {
  const cleanup = vi.fn()
  const late = vi.fn()
  registerComponent(function Box() {
    return cleanup
  })
  registerHook(function useLate(el, props) {
    late(el, props.value)
  })
  document.body.innerHTML = '<div class="Box"></div>'
  const el = document.body.firstElementChild
  runtime = start({ attributePrefix: 'data' })
  el.setAttribute('data-use-late', 'one')
  await Promise.resolve()
  expect(late).toHaveBeenCalledWith(el, 'one')
  el.setAttribute('data-use-late', 'two')
  await Promise.resolve()
  runtime.scan()
  expect(late).toHaveBeenCalledOnce()
  expect(cleanup).not.toHaveBeenCalled()
  el.remove()
  await Promise.resolve()
  expect(cleanup).toHaveBeenCalledOnce()
})

it('discovers a later hook beside a directive with a disposer', async () => {
  const cleanup = vi.fn()
  const late = vi.fn()
  registerHook(function useExisting() {
    return cleanup
  })
  document.body.innerHTML = '<div use-existing></div>'
  const el = document.body.firstElementChild
  runtime = start()
  registerHook(function useAdditional() {
    late()
  })
  el.setAttribute('use-additional', '')
  runtime.scan()
  expect(late).toHaveBeenCalledOnce()
  await Promise.resolve()
  runtime.scan()
  expect(late).toHaveBeenCalledOnce()
  el.remove()
  await Promise.resolve()
  expect(cleanup).toHaveBeenCalledOnce()
})

it('guards a nested scan by element and hook name without creating dummy teardowns', () => {
  const calls = []
  registerHook(function useNested(el) {
    calls.push(el)
    if (calls.length === 1) scan()
  })
  document.body.innerHTML = '<div use-nested></div><div use-nested></div>'
  const [first, second] = document.body.children
  scan()
  expect(calls).toHaveLength(2)
  expect(calls[0]).toBe(first)
  expect(calls[1]).toBe(second)
  expect(lifecycleManager.hasRegistration(first)).toBe(false)
})

it('retries only the failed setup and preserves its sibling', () => {
  const error = new Error('setup failed')
  const sibling = vi.fn()
  const retry = vi.fn().mockImplementationOnce(() => { throw error })
  registerHook(function useSibling() {
    sibling()
    return () => sibling('cleanup')
  })
  registerHook(function useRetry() {
    retry()
  })
  document.body.innerHTML = '<div use-sibling use-retry></div>'
  scan()
  expectLoggedError('Error in withHookContext:', error)
  scan()
  scan()
  expect(retry).toHaveBeenCalledTimes(2)
  expect(sibling).toHaveBeenCalledOnce()
})

it('tears down a manually scanned mount removed before the observer runs', async () => {
  const mounted = vi.fn()
  const click = vi.fn()
  registerHook(function useQuick(el) {
    mounted()
    useEvents(el, { click })
  })
  runtime = start()
  document.body.innerHTML = '<button use-quick></button>'
  const el = document.body.firstElementChild
  runtime.scan()
  el.click()
  expect(click).toHaveBeenCalledOnce()
  el.remove()
  await Promise.resolve()
  el.click()
  expect(click).toHaveBeenCalledOnce()

  document.body.append(el)
  await Promise.resolve()
  el.click()
  expect(mounted).toHaveBeenCalledTimes(2)
  expect(click).toHaveBeenCalledTimes(2)
})

it('does not loop when a failed late directive writes its own attribute', async () => {
  const error = new Error('setup failed')
  let attempts = 0
  registerHook(function useHost() {})
  registerHook(function useAttempt(el) {
    attempts++
    if (attempts === 1) {
      el.setAttribute('use-attempt', 'changed')
      throw error
    }
  })
  document.body.innerHTML = '<div use-host></div>'
  const el = document.body.firstElementChild
  runtime = start()
  el.setAttribute('use-attempt', '')
  await Promise.resolve()
  await Promise.resolve()
  expectLoggedError('Error in withHookContext:', error)
  expect(attempts).toBe(1)
  runtime.scan()
  expect(attempts).toBe(2)
})

it('blocks automatic retries after a failed directive removes and re-adds its attribute', async () => {
  const error = new Error('toggle failed')
  const other = vi.fn()
  let attempts = 0
  let fail = true
  registerHook(function useAnchor() {})
  registerHook(function useToggle(el) {
    attempts++
    // Bound the reproduction so a regression cannot hang the test process.
    if (attempts <= 3) {
      el.removeAttribute('use-toggle')
      el.setAttribute('use-toggle', '')
    }
    if (fail) throw error
  })
  registerHook(function useOther() {
    other()
  })
  document.body.innerHTML = '<div use-anchor></div>'
  const el = document.body.firstElementChild
  runtime = start()
  el.setAttribute('use-toggle', '')
  for (let i = 0; i < 8; i++) await Promise.resolve()
  expectLoggedError('Error in withHookContext:', error)
  expect(attempts).toBe(1)

  el.setAttribute('use-other', '')
  for (let i = 0; i < 2; i++) {
    el.removeAttribute('use-toggle')
    el.setAttribute('use-toggle', String(i))
    await Promise.resolve()
  }
  expect(other).toHaveBeenCalledOnce()
  expect(attempts).toBe(1)

  // Scanning just the siblings must not re-enable automatic retries.
  el.removeAttribute('use-toggle')
  runtime.scan()
  el.setAttribute('use-toggle', '')
  await Promise.resolve()
  expect(attempts).toBe(1)

  runtime.scan()
  expectLoggedError('Error in withHookContext:', error)
  await Promise.resolve()
  expect(attempts).toBe(2)
  el.remove()
  await Promise.resolve()
  fail = false
  document.body.append(el)
  await Promise.resolve()
  await Promise.resolve()
  expect(attempts).toBe(3)
  expect(other).toHaveBeenCalledTimes(2)
})

it.each(['start', 'scan'])('defers a failed sibling in a nested %s pass until an explicit retry', pass => {
  const error = new Error('nested failure')
  const attempt = vi.fn().mockImplementationOnce(() => { throw error })
  registerHook(function useReenter() {
    scan()
  })
  registerHook(function useFallible() {
    attempt()
  })
  document.body.innerHTML = '<div use-reenter use-fallible></div>'
  if (pass === 'start') runtime = start()
  else scan()
  expectLoggedError('Error in withHookContext:', error)
  expect(attempt).toHaveBeenCalledOnce()
  scan()
  expect(attempt).toHaveBeenCalledTimes(2)
})

it('disposes only the failed setup’s events before retrying', async () => {
  const error = new Error('listener failure')
  const fragile = vi.fn()
  const stable = vi.fn()
  const nested = vi.fn()
  let attempts = 0
  registerHook(function useStable(el) {
    useEvents(el, { click: stable })
  })
  registerHook(function useFragile(el) {
    useEvents(el, { click: fragile })
    if (++attempts === 1) {
      scan()
      throw error
    }
  })
  registerHook(function useInner(el) {
    useEvents(el, { click: nested })
  })
  runtime = start()
  document.body.innerHTML = '<button use-stable use-fragile use-inner></button>'
  const el = document.body.firstElementChild
  runtime.scan()
  expectLoggedError('Error in withHookContext:', error)
  el.click()
  expect(fragile).not.toHaveBeenCalled()
  expect(stable).toHaveBeenCalledOnce()
  expect(nested).toHaveBeenCalledOnce()
  stable.mockClear()
  nested.mockClear()

  runtime.scan()
  el.click()
  expect(attempts).toBe(2)
  expect(fragile).toHaveBeenCalledOnce()
  expect(stable).toHaveBeenCalledOnce()
  expect(nested).toHaveBeenCalledOnce()
  await Promise.resolve()
  el.remove()
  await Promise.resolve()
  el.click()
  expect(fragile).toHaveBeenCalledOnce()
  expect(stable).toHaveBeenCalledOnce()
  expect(nested).toHaveBeenCalledOnce()
})

it('continues disposing failed setup bindings and reports the setup error when a disposer throws', () => {
  const setupError = new Error('setup failed')
  const cleanupError = new Error('removal failed')
  const broken = document.createElement('button')
  vi.spyOn(broken, 'removeEventListener').mockImplementation(() => { throw cleanupError })
  const healthy = vi.fn()
  const sibling = vi.fn()
  registerHook(function useSibling(el) {
    useEvents(el, { click: sibling })
  })
  registerHook(function useFragile(el) {
    useEvents(broken, { click: vi.fn() })
    useEvents(el, { click: healthy })
    throw setupError
  })

  document.body.innerHTML = '<button use-sibling use-fragile></button>'
  runtime = start()
  document.body.firstElementChild.click()
  expect(sibling).toHaveBeenCalledOnce()
  expect.soft(healthy).not.toHaveBeenCalled()
  expectLoggedError('Error in effect cleanup:', cleanupError)
  expectLoggedError('Error in withHookContext:', setupError)
})

it('forgets a failed scan on removal even before the observer tracks the element', async () => {
  const error = new Error('early failure')
  const attempt = vi.fn().mockImplementationOnce(() => { throw error })
  registerHook(function useEarly() {
    attempt()
  })
  runtime = start()
  document.body.innerHTML = '<button use-early></button>'
  const el = document.body.firstElementChild
  runtime.scan()
  expectLoggedError('Error in withHookContext:', error)
  el.remove()
  await Promise.resolve()
  document.body.append(el)
  await Promise.resolve()
  expect(attempt).toHaveBeenCalledTimes(2)
})
