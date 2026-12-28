import { afterEach, expect, it, vi } from 'vitest'
import { registerComponent, registerHook, scan, signal, start, useEvents } from '../../index.browser.js'
import { clearHookRegistry } from '../core/hookRegistry.js'
import { clearRegistry } from '../core/registry.js'
import { expectLoggedError } from './setup.js'

let runtime

afterEach(async () => {
  document.body.replaceChildren()
  await Promise.resolve()
  runtime?.stop()
  clearRegistry()
  clearHookRegistry()
  vi.restoreAllMocks()
})

it('removes the failed attempt before observer delivery and keeps only the successful retry', async () => {
  const error = new Error('first setup failed')
  const clicks = []
  let attempts = 0
  registerComponent(function Panel(el) {
    const attempt = ++attempts
    useEvents(el, { click: () => clicks.push(attempt) })
    if (attempt === 1) throw error
  })
  runtime = start()
  const el = document.createElement('button')
  el.setAttribute('use-component', 'Panel')
  document.body.append(el)
  scan()
  expectLoggedError('Error in withHookContext:', error)
  el.remove()
  await Promise.resolve()
  el.click()
  expect.soft(clicks.splice(0)).toEqual([])

  document.body.append(el)
  scan()
  await Promise.resolve()
  el.click()
  expect(attempts).toBe(2)
  expect.soft(clicks.splice(0)).toEqual([2])

  el.remove()
  await Promise.resolve()
  el.click()
  expect(clicks).toEqual([])
})

it('immediately rolls back signal-backed targets without disturbing other owners', async () => {
  const error = new Error('failed binding')
  const failed = vi.fn()
  const handler = signal(failed)
  const subscribe = vi.spyOn(handler, 'subscribe')
  const stable = signal(vi.fn())
  const next = vi.fn()
  registerHook(function useStable(el) {
    useEvents(el, { ping: stable })
  })
  document.body.innerHTML = '<button class="Panel" use-stable></button><button use-stable></button>'
  const [el, other] = document.body.children
  runtime = start()
  registerComponent(function Panel(target) {
    useEvents([target, other, window], { ping: handler })
    throw error
  })
  scan()
  expectLoggedError('Error in withHookContext:', error)
  const dispatch = () => {
    for (const target of [el, other, window]) target.dispatchEvent(new Event('ping'))
  }
  dispatch()
  expect.soft(failed).not.toHaveBeenCalled()
  expect(stable.value).toHaveBeenCalledTimes(2)

  handler.value = next
  const updated = vi.fn()
  stable.value = updated
  await Promise.resolve()
  dispatch()
  expect(subscribe).not.toHaveBeenCalled()
  expect(next).not.toHaveBeenCalled()
  expect.soft(failed).not.toHaveBeenCalled()
  expect(updated).toHaveBeenCalledTimes(2)
})

it('preserves successful bindings installed during a nested scan of the same element', () => {
  const error = new Error('outer failed')
  const failed = vi.fn()
  const nested = vi.fn()
  registerComponent(function Outer(el) {
    useEvents(el, { click: failed })
    el.className = 'Inner'
    scan()
    throw error
  })
  registerComponent(function Inner(el) {
    useEvents(el, { click: nested })
  })
  runtime = start()
  document.body.innerHTML = '<button class="Outer"></button>'
  scan()
  expectLoggedError('Error in withHookContext:', error)
  document.body.firstElementChild.click()
  expect(nested).toHaveBeenCalledOnce()
  expect(failed).not.toHaveBeenCalled()
})

it('reports the original failure and continues rollback when a disposer throws', () => {
  const error = new Error('setup failed')
  const cleanupError = new Error('removal failed')
  const broken = document.createElement('button')
  vi.spyOn(broken, 'removeEventListener').mockImplementation(() => { throw cleanupError })
  const healthy = vi.fn()
  const sameBinding = vi.fn()
  registerComponent(function Panel(el) {
    useEvents([broken, el], { click: sameBinding })
    useEvents(el, { click: healthy })
    throw error
  })
  runtime = start()
  document.body.innerHTML = '<button class="Panel"></button>'
  const el = document.body.firstElementChild
  const remove = vi.spyOn(el, 'removeEventListener')
  scan()
  expect(remove).toHaveBeenCalledTimes(2)
  el.click()
  broken.click()
  el.remove()
  expect.soft(healthy).not.toHaveBeenCalled()
  expect.soft(sameBinding).not.toHaveBeenCalled()
  expectLoggedError('Error in effect cleanup:', cleanupError)
  expectLoggedError('Error in withHookContext:', error)
})
