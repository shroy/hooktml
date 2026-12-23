import { afterEach, expect, it, vi } from 'vitest'
import { registerHook, start, useChildren } from '../../index.browser.js'

let runtime

afterEach(async () => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
  await Promise.resolve()
  runtime?.stop()
})

function watch(root, prefix = 'demo') {
  const { item, items } = useChildren(root, prefix, { signals: ['item'] })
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

it('scans the final scope after hooks initialize within the delivery', async () => {
  registerHook(function useScope(el) {
    el.setAttribute('use-demo', '')
    return () => {}
  })
  document.body.innerHTML = '<div use-demo><i demo-item id="a"></i><b></b></div>'
  const root = document.body.firstElementChild
  const a = root.firstElementChild
  runtime = start()
  const list = watch(root)

  root.lastElementChild.remove()
  root.insertAdjacentHTML('afterbegin', '<section use-scope><i demo-item id="b"></i></section>')
  await Promise.resolve()
  await Promise.resolve()

  expect(root.firstElementChild.hasAttribute('use-demo')).toBe(true)
  expect(list.item.value).toBe(a)
  expect(list.items.value).toEqual([a])
  expect(list.scan).toHaveBeenCalledTimes(1)
  expect(list.notify).toHaveBeenCalledTimes(1)
  expect(list.notify).toHaveBeenCalledWith([a])
  expect(list.items.value).toEqual(useChildren(root, 'demo').items)
})

it('keeps inner removals local to the nearest matching scope', async () => {
  document.body.innerHTML = `
    <div use-demo>
      <i demo-item></i>
      <section use-demo><i demo-item></i><span><i demo-item></i></span></section>
    </div>`
  const root = document.body.firstElementChild
  const inner = root.lastElementChild
  runtime = start()
  const outer = watch(root)
  const nested = watch(inner)
  const original = outer.items.value

  inner.firstElementChild.remove()
  await Promise.resolve()
  inner.lastElementChild.firstElementChild.remove()
  await Promise.resolve()

  expect(nested.scan).toHaveBeenCalledTimes(2)
  expect(nested.notify).toHaveBeenCalledTimes(2)
  expect(nested.item.value).toBeNull()
  expect(nested.items.value).toEqual([])
  expect(outer.scan).not.toHaveBeenCalled()
  expect(outer.notify).not.toHaveBeenCalled()
  expect(outer.items.value).toBe(original)
})

it('updates both prefixes on removal and skips a watcher disposed later in the batch', async () => {
  document.body.innerHTML = `
    <div use-demo>
      <section use-other><i demo-item other-item></i><i demo-item other-item></i></section>
      <i demo-item></i>
    </div>`
  const root = document.body.firstElementChild
  const inner = root.firstElementChild
  const last = root.lastElementChild
  runtime = start()
  const outer = watch(root)
  const nested = watch(inner, 'other')

  inner.firstElementChild.remove()
  await Promise.resolve()
  expect(outer.item.value).toBe(inner.firstElementChild)
  expect(nested.item.value).toBe(inner.firstElementChild)
  expect(nested.notify).toHaveBeenCalledTimes(1)

  inner.firstElementChild.remove()
  inner.remove()
  await Promise.resolve()
  expect(outer.item.value).toBe(last)
  expect(outer.items.value).toEqual([last])
  expect(outer.notify).toHaveBeenCalledTimes(2)
  expect(nested.notify).toHaveBeenCalledTimes(1)
})

it('updates both sides of a move across a nested boundary and handles removing its wrapper', async () => {
  document.body.innerHTML = `
    <div use-demo>
      <div><i demo-item></i><section use-demo><i demo-item></i></section></div>
    </div>`
  const root = document.body.firstElementChild
  const wrapper = root.firstElementChild
  const inner = wrapper.lastElementChild
  const moved = inner.firstElementChild
  runtime = start()
  const outer = watch(root)
  const nested = watch(inner)

  wrapper.prepend(moved)
  await Promise.resolve()
  expect(outer.item.value).toBe(moved)
  expect(nested.item.value).toBeNull()
  expect(outer.notify).toHaveBeenCalledTimes(1)
  expect(nested.notify).toHaveBeenCalledTimes(1)

  wrapper.remove()
  await Promise.resolve()
  expect(outer.item.value).toBeNull()
  expect(outer.items.value).toEqual([])
  expect(outer.notify).toHaveBeenCalledTimes(2)
  expect(nested.notify).toHaveBeenCalledTimes(1)
})
