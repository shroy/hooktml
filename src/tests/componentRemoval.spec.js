import { afterEach, expect, it, vi } from 'vitest'
import { registerComponent, registerHook, scan, start, useEvents } from '../../index.browser.js'
import { clearHookRegistry } from '../core/hookRegistry.js'
import { isInitialized } from '../core/initialization.js'
import { clearRegistry } from '../core/registry.js'

let runtime

afterEach(async () => {
  document.body.replaceChildren()
  await Promise.resolve()
  runtime?.stop()
  clearRegistry()
  clearHookRegistry()
})

it.each(['void', 'disposer'])('tears down a scanned %s component removed before observer delivery', async kind => {
  const setup = vi.fn()
  const cleanup = vi.fn()
  const click = vi.fn()
  const ping = vi.fn()
  registerComponent(function Panel(el) {
    setup()
    useEvents(el, { click })
    useEvents(window, { ping })
    if (kind === 'disposer') return cleanup
  })

  runtime = start()
  const el = document.createElement('button')
  el.setAttribute('use-component', 'Panel')
  const dispatch = () => {
    el.click()
    window.dispatchEvent(new Event('ping'))
  }

  document.body.append(el)
  scan()
  runtime.scan()
  expect(setup).toHaveBeenCalledOnce()
  dispatch()
  expect(click).toHaveBeenCalledOnce()
  expect(ping).toHaveBeenCalledOnce()

  el.remove()
  expect(cleanup).not.toHaveBeenCalled()
  await Promise.resolve()
  dispatch()
  expect(click).toHaveBeenCalledOnce()
  expect(ping).toHaveBeenCalledOnce()
  expect(isInitialized(el)).toBe(false)
  expect(cleanup).toHaveBeenCalledTimes(kind === 'disposer' ? 1 : 0)

  document.body.append(el)
  await Promise.resolve()
  expect(setup).toHaveBeenCalledTimes(2)
  scan()
  dispatch()
  expect(setup).toHaveBeenCalledTimes(2)
  expect(click).toHaveBeenCalledTimes(2)
  expect(ping).toHaveBeenCalledTimes(2)

  el.remove()
  await Promise.resolve()
  dispatch()
  expect(click).toHaveBeenCalledTimes(2)
  expect(ping).toHaveBeenCalledTimes(2)
  expect(cleanup).toHaveBeenCalledTimes(kind === 'disposer' ? 2 : 0)
})

it('cleans a scanned subtree once and leaves a neighboring hook active', async () => {
  const removed = []
  const click = vi.fn()
  registerComponent(function Child() {
    return { cleanup: () => removed.push('component') }
  })
  registerHook(function useProbe(el) {
    useEvents(el, { click })
    return () => removed.push(el.id)
  })

  document.body.innerHTML = '<button id="outside" use-probe></button>'
  const outside = document.body.firstElementChild
  runtime = start()
  const parent = document.createElement('section')
  parent.innerHTML = '<div><i class="Child"></i><button id="inside" use-probe></button></div>'
  const inside = parent.querySelector('button')
  document.body.append(parent)
  scan()
  parent.remove()
  await Promise.resolve()
  expect(removed).toEqual(['component', 'inside'])
  inside.click()
  outside.click()
  expect(click).toHaveBeenCalledOnce()
  expect(click.mock.lastCall[0].target).toBe(outside)
})

it('preserves teardown and remount order when a scanned component moves before delivery', async () => {
  const calls = []
  registerComponent(function Moving(el) {
    const parent = el.parentElement.id
    calls.push('mount ' + parent)
    return () => calls.push('cleanup ' + parent)
  })
  document.body.innerHTML = '<div id="from"></div><div id="to"></div>'
  const [from, to] = document.body.children
  runtime = start()
  const el = document.createElement('div')
  el.className = 'Moving'
  from.append(el)
  scan()
  to.append(el)
  expect(calls).toEqual(['mount from'])
  await Promise.resolve()
  expect(calls).toEqual(['mount from', 'cleanup from', 'mount to'])
})
