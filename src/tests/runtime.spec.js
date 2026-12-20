import { afterEach, expect, it, vi } from 'vitest'
import { registerHook, start, useEvents } from '../../index.browser.js'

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
