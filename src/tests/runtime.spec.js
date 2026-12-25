import { afterEach, expect, it, vi } from 'vitest'
import { registerComponent, registerHook, signal, start, useEvents } from '../../index.browser.js'

let runtime

afterEach(async () => {
  document.body.replaceChildren()
  await Promise.resolve()
  runtime?.stop()
})

it('mounts once, honors a returned disposer and remounts after removal', async () => {
  const mounted = vi.fn()
  const click = vi.fn()
  registerHook(function useProbe(el) {
    mounted(el)
    return useEvents(el, { click })
  })
  document.body.innerHTML = '<button use-probe></button>'
  const el = document.body.firstElementChild
  runtime = start()
  expect(mounted).toHaveBeenCalledTimes(1)
  runtime.scan()
  el.click()
  expect(mounted).toHaveBeenCalledTimes(1)
  expect(click).toHaveBeenCalledTimes(1)

  el.remove()
  await Promise.resolve()
  el.click()
  expect(click).toHaveBeenCalledTimes(1)

  document.body.append(el)
  await Promise.resolve()
  runtime.scan()
  el.click()
  expect(mounted).toHaveBeenCalledTimes(2)
  expect(click).toHaveBeenCalledTimes(2)
})

it('removes only the unmounted component’s local and shared listeners and subscriptions', async () => {
  const click = vi.fn()
  const ping = vi.fn()
  const next = vi.fn()
  const handler = signal(ping)
  const subscribe = handler.subscribe
  const unsubscribes = []
  handler.subscribe = callback => {
    const unsubscribe = vi.fn(subscribe(callback))
    unsubscribes.push(unsubscribe)
    return unsubscribe
  }
  registerComponent(function Listener(el) {
    useEvents(el, { click })
    useEvents(window, { ping: handler })
  })
  document.body.innerHTML = '<button class="Listener"></button><button class="Listener"></button>'
  const [first, second] = document.body.children
  runtime = start()
  const dispatch = () => {
    first.click()
    second.click()
    window.dispatchEvent(new Event('ping'))
  }
  dispatch()
  expect(click).toHaveBeenCalledTimes(2)
  expect(ping).toHaveBeenCalledTimes(2)
  expect(unsubscribes).toHaveLength(2)

  first.remove()
  await Promise.resolve()
  expect(unsubscribes[0]).toHaveBeenCalledOnce()
  expect(unsubscribes[1]).not.toHaveBeenCalled()
  handler.value = next
  dispatch()
  expect(click).toHaveBeenCalledTimes(3)
  expect(click.mock.lastCall[0].target).toBe(second)
  expect(ping).toHaveBeenCalledTimes(2)
  expect(next).toHaveBeenCalledOnce()

  document.body.append(first)
  await Promise.resolve()
  dispatch()
  expect(click).toHaveBeenCalledTimes(5)
  expect(next).toHaveBeenCalledTimes(3)
})
