import { afterEach, expect, it, vi } from 'vitest'
import { start, useChildren } from '../../index.browser.js'

let runtime

afterEach(async () => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
  await Promise.resolve()
  runtime?.stop()
})

function watch(root) {
  const { item, items } = useChildren(root, 'demo', { signals: ['item'] })
  const notify = vi.fn()
  items.subscribe(notify)
  const scan = vi.spyOn(root, 'getElementsByTagName')
  return { item, items, notify, scan }
}

it('rescans once after a single nested removal and preserves the nested hook boundary', async () => {
  document.body.innerHTML = `
    <div use-demo>
      <section><i demo-item></i></section>
      <div use-demo><i demo-item></i></div>
    </div>`
  const root = document.body.firstElementChild
  const [section, inner] = root.children
  runtime = start()
  const outer = watch(root)
  const nested = watch(inner)

  section.firstElementChild.remove()
  await Promise.resolve()
  expect(outer.scan).toHaveBeenCalledTimes(1)
  expect(outer.notify).toHaveBeenCalledTimes(1)
  expect(outer.item.value).toBeNull()
  expect(outer.items.value).toEqual([])
  expect(nested.item.value).toBe(inner.firstElementChild)
  expect(nested.scan).not.toHaveBeenCalled()
  expect(nested.notify).not.toHaveBeenCalled()
})

it('rescans once for a removed subtree and once for a batch of separate removals', async () => {
  document.body.innerHTML = `
    <div use-demo>
      <section><i demo-item></i><i demo-item></i></section>
      <i demo-item></i><i demo-item></i>
    </div>
    <div use-demo><i demo-item></i></div>`
  const [root, other] = document.body.children
  const [section, first, second] = root.children
  runtime = start()
  const list = watch(root)
  const unrelated = watch(other)

  section.remove()
  await Promise.resolve()
  expect(list.scan).toHaveBeenCalledTimes(1)
  expect(list.notify).toHaveBeenCalledTimes(1)
  expect(list.item.value).toBe(first)
  expect(list.items.value).toEqual([first, second])

  first.remove()
  second.remove()
  await Promise.resolve()
  expect(list.scan).toHaveBeenCalledTimes(2)
  expect(list.notify).toHaveBeenCalledTimes(2)
  expect(list.item.value).toBeNull()
  expect(list.items.value).toEqual([])
  expect(unrelated.scan).not.toHaveBeenCalled()
  expect(unrelated.notify).not.toHaveBeenCalled()
})

it('rescans each affected list once when moving within and between lists', async () => {
  document.body.innerHTML = `
    <div use-demo><i demo-item id="a"></i><i demo-item id="b"></i></div>
    <div use-demo><i demo-item id="c"></i></div>`
  const [source, destination] = document.body.children
  const [a, b] = source.children
  const c = destination.firstElementChild
  runtime = start()
  const left = watch(source)
  const right = watch(destination)

  source.append(a)
  await Promise.resolve()
  expect(left.item.value).toBe(b)
  expect(left.items.value).toEqual([b, a])
  expect(left.scan).toHaveBeenCalledTimes(1)
  expect(left.notify).toHaveBeenCalledTimes(1)
  expect(right.scan).not.toHaveBeenCalled()

  destination.prepend(b)
  await Promise.resolve()
  expect(left.item.value).toBe(a)
  expect(left.items.value).toEqual([a])
  expect(right.item.value).toBe(b)
  expect(right.items.value).toEqual([b, c])
  expect(left.scan).toHaveBeenCalledTimes(2)
  expect(left.notify).toHaveBeenCalledTimes(2)
  expect(right.scan).toHaveBeenCalledTimes(1)
  expect(right.notify).toHaveBeenCalledTimes(1)
})

it('only traverses the detached subtree for cleanup when no children are watched', async () => {
  document.body.innerHTML = '<div><section><i demo-item></i></section></div>'
  const root = document.body.firstElementChild
  const section = root.firstElementChild
  runtime = start()
  const parentScan = vi.spyOn(root, 'getElementsByTagName')
  const subtreeScan = vi.spyOn(section, 'getElementsByTagName')

  section.remove()
  await Promise.resolve()
  expect(parentScan).not.toHaveBeenCalled()
  expect(subtreeScan).toHaveBeenCalledTimes(1)
})
