import { afterEach, expect, it, vi } from 'vitest'
import { registerHook, signal, start, useChildren, useEvents } from '../../index.browser.js'

// Reproduced on 0.7.0. Remove .fails as each behavior is fixed.
// An unexpected pass fails verification.
let runtime

afterEach(async () => {
  document.body.replaceChildren()
  await Promise.resolve()
  runtime?.stop()
  runtime = undefined
})

it.fails('initializes a void hook once per mount across startup and rescans', async () => {
  const mounted = vi.fn()
  registerHook(function useProbe(el) {
    mounted(el)
  })
  document.body.innerHTML = '<div use-probe></div>'
  const el = document.body.firstElementChild
  runtime = start()
  expect(mounted).toHaveBeenCalledTimes(1)
  runtime.scan()
  expect(mounted).toHaveBeenCalledTimes(1)

  el.remove()
  await Promise.resolve()
  document.body.append(el)
  await Promise.resolve()
  runtime.scan()
  expect(mounted).toHaveBeenCalledTimes(2)
})

it.fails('disposes local and external listeners and subscriptions on removal', async () => {
  const click = vi.fn()
  const ping = vi.fn()
  const next = vi.fn()
  const handler = signal(ping)
  registerHook(function useListen(el) {
    useEvents(el, { click })
    useEvents(window, { ping: handler })
    return () => {} // Isolate listener cleanup from duplicate void-hook registration.
  })
  document.body.innerHTML = '<button use-listen></button>'
  const el = document.body.firstElementChild
  const dispatch = () => {
    el.click()
    window.dispatchEvent(new Event('ping'))
  }
  runtime = start()
  runtime.scan()
  dispatch()
  expect(click).toHaveBeenCalledTimes(1)
  expect(ping).toHaveBeenCalledTimes(1)

  el.remove()
  await Promise.resolve()
  dispatch()
  handler.value = next
  dispatch()
  expect(click).toHaveBeenCalledTimes(1)
  expect(ping).toHaveBeenCalledTimes(1)
  expect(next).not.toHaveBeenCalled()

  document.body.append(el)
  await Promise.resolve()
  dispatch()
  expect(click).toHaveBeenCalledTimes(2)
  expect(next).toHaveBeenCalledTimes(1)
})

it.fails('keeps child signals current after removal and reinsertion', async () => {
  document.body.innerHTML = '<div><section><button demo-item></button></section></div>'
  const root = document.body.firstElementChild
  const parent = root.firstElementChild
  const first = parent.firstElementChild
  const second = first.cloneNode()
  second.id = 'second'
  runtime = start()
  const { item, items } = useChildren(root, 'demo', { signals: ['item'] })
  parent.append(second)
  await Promise.resolve()
  expect(items.value).toHaveLength(2)

  first.remove()
  await Promise.resolve()
  expect(item.value).toBe(second)
  expect(items.value).toEqual([second])

  second.remove()
  await Promise.resolve()
  expect(item.value).toBeNull()
  expect(items.value).toEqual([])

  parent.append(first)
  await Promise.resolve()
  expect(item.value).toBe(first)
  expect(items.value).toEqual([first])
})
