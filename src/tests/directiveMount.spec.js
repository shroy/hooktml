import { afterEach, expect, it, vi } from 'vitest'
import { registerComponent, registerHook, scan, start, useEvents } from '../../index.browser.js'
import { initConfig } from '../core/config.js'
import { lifecycleManager } from '../core/initialization.js'
import { expectLoggedError } from './setup.js'

let runtime

afterEach(async () => {
  document.body.replaceChildren()
  await Promise.resolve()
  runtime?.stop()
  runtime = undefined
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
