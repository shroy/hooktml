import { afterEach, expect, it, vi } from 'vitest'
import { registerHook, start, useChildren } from '../../index.browser.js'
import { runCleanupFunctions, withHookContext } from '../core/hookContext.js'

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

it('preserves per-record move notifications and updates the former list once', async () => {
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
  // As on main, the moved node is in the destination during both records.
  expect(left.scan).toHaveBeenCalledTimes(2)
  expect(left.notify).toHaveBeenCalledTimes(2)
  expect(right.scan).not.toHaveBeenCalled()
  left.scan.mockClear()
  left.notify.mockClear()

  destination.prepend(b)
  await Promise.resolve()
  expect(left.item.value).toBe(a)
  expect(left.items.value).toEqual([a])
  expect(right.item.value).toBe(b)
  expect(right.items.value).toEqual([b, c])
  expect(left.scan).toHaveBeenCalledTimes(1)
  expect(left.notify).toHaveBeenCalledTimes(1)
  expect(right.scan).toHaveBeenCalledTimes(2)
  expect(right.notify).toHaveBeenCalledTimes(2)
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
  expect(outer.notify).toHaveBeenCalledTimes(2)
  expect(nested.notify).toHaveBeenCalledTimes(1)

  wrapper.remove()
  await Promise.resolve()
  expect(outer.item.value).toBeNull()
  expect(outer.items.value).toEqual([])
  expect(outer.notify).toHaveBeenCalledTimes(3)
  expect(nested.notify).toHaveBeenCalledTimes(1)
})

it.each(['before', 'after'])('drops a moved item when its former parent becomes a scope %s the move', async order => {
  document.body.innerHTML = `
    <div use-demo>
      <section><i demo-item id="a"></i></section>
      <i demo-item id="c"></i>
      <aside use-demo><i demo-item id="d"></i></aside>
    </div>`
  const root = document.body.firstElementChild
  const [section, c, aside] = root.children
  const a = section.firstElementChild
  const d = aside.firstElementChild
  runtime = start()
  const outer = watch(root)
  const nested = watch(aside)
  expect(outer.items.value).toEqual([a, c])

  if (order === 'before') section.setAttribute('use-demo', '')
  aside.append(a)
  if (order === 'after') section.setAttribute('use-demo', '')
  await Promise.resolve()
  await Promise.resolve()

  expect(outer.item.value).toBe(c)
  expect(outer.items.value).toEqual([c])
  expect(nested.items.value).toEqual([d, a])
  expect(outer.notify).toHaveBeenCalledTimes(2)
  expect(nested.notify).toHaveBeenCalledTimes(2)
})

it('makes an added child visible to its own hook during initialization', async () => {
  let items
  registerHook(function useParent(el) {
    items = useChildren(el, 'demo', { signals: ['item'] }).items
    return () => {}
  })
  registerHook(function useChild(el) {
    el.textContent = String(items.value.indexOf(el) + 1)
    return () => {}
  })
  document.body.innerHTML = '<div use-parent><i demo-item id="a"></i></div>'
  const root = document.body.firstElementChild
  runtime = start()
  expect(items.value).toEqual([root.firstElementChild])

  root.insertAdjacentHTML('beforeend', '<i demo-item use-child id="b"></i>')
  await Promise.resolve()
  await Promise.resolve()

  expect(items.value).toEqual([root.firstElementChild, root.lastElementChild])
  expect(root.lastElementChild.textContent).toBe('2')
})

it('corrects an eager addition when its hook establishes a nested scope before removal processing', async () => {
  registerHook(function useNestedScope(el) {
    el.setAttribute('use-demo', '')
    return () => {}
  })
  document.body.innerHTML = '<div use-demo><i demo-item id="a"></i><b></b></div>'
  const root = document.body.firstElementChild
  const a = root.firstElementChild
  runtime = start()
  const list = watch(root)

  root.insertAdjacentHTML('afterbegin', '<section use-nested-scope><i demo-item id="b"></i></section>')
  root.lastElementChild.remove()
  await Promise.resolve()
  await Promise.resolve()

  expect(list.item.value).toBe(a)
  expect(list.items.value).toEqual([a])
})

const lists = new WeakMap()

it.each(['same', 'other'])('shows the new index when a moved hook remounts in the %s list', async target => {
  registerHook(function usePosition(el) {
    el.textContent = String(lists.get(el.parentElement).items.value.indexOf(el) + 1)
    return () => {}
  })
  document.body.innerHTML = `
    <div use-demo><i demo-item id="a" use-position></i><i demo-item id="b"></i></div>
    <div use-demo><i demo-item id="c"></i></div>`
  const [left, right] = document.body.children
  const [a, b] = left.children
  const c = right.firstElementChild
  lists.set(left, watch(left))
  lists.set(right, watch(right))
  runtime = start()
  expect(a.textContent).toBe('1')

  const destination = target === 'same' ? left : right
  destination.append(a)
  await Promise.resolve()
  await Promise.resolve()

  expect(lists.get(destination).items.value).toEqual([target === 'same' ? b : c, a])
  expect(a.textContent).toBe('2')
})

it('rescans a second addition after the first child hook scopes its parent', async () => {
  registerHook(function useScopeParent(el) {
    el.parentElement.setAttribute('use-demo', '')
    return () => {}
  })
  document.body.innerHTML = '<div use-demo><i demo-item id="a"></i></div>'
  const root = document.body.firstElementChild
  const a = root.firstElementChild
  runtime = start()
  const list = watch(root)

  root.insertAdjacentHTML('afterbegin', '<section><i demo-item id="b" use-scope-parent></i></section>')
  root.insertAdjacentHTML('beforeend', '<i demo-item id="c"></i>')
  await Promise.resolve()
  await Promise.resolve()

  expect(list.item.value).toBe(a)
  expect(list.items.value).toEqual([a, root.lastElementChild])
  expect(list.items.value).toEqual(useChildren(root, 'demo').items)
})

it.each(['before', 'after'])('rescans the outer list when a scope is set %s a nested addition', async order => {
  document.body.innerHTML = '<div use-demo><section><i demo-item id="a"></i></section><i demo-item id="c"></i></div>'
  const root = document.body.firstElementChild
  const [section, c] = root.children
  runtime = start()
  const list = watch(root)

  if (order === 'before') section.setAttribute('use-demo', '')
  section.insertAdjacentHTML('beforeend', '<i demo-item id="e"></i>')
  if (order === 'after') section.setAttribute('use-demo', '')
  await Promise.resolve()
  await Promise.resolve()

  expect(list.item.value).toBe(c)
  expect(list.items.value).toEqual([c])
})

it('only emits for the changed signal when a former parent loses a child', async () => {
  document.body.innerHTML = '<div use-demo><i demo-item></i><b demo-label></b><span></span></div>'
  const root = document.body.firstElementChild
  runtime = start()
  const { items, labels } = useChildren(root, 'demo', { signals: ['item', 'label'] })
  const original = items.value
  const originalLabels = labels.value
  const notify = vi.fn()
  items.subscribe(notify)

  root.lastElementChild.remove()
  await Promise.resolve()
  expect(notify).not.toHaveBeenCalled()
  expect(items.value).toBe(original)
  expect(labels.value).toBe(originalLabels)

  root.lastElementChild.remove()
  await Promise.resolve()

  expect(notify).not.toHaveBeenCalled()
  expect(items.value).toBe(original)
  expect(labels.value).toEqual([])
})

it('keeps cleaned signals frozen across a stopped removal and restart', async () => {
  document.body.innerHTML = '<div><i demo-item></i></div>'
  const root = document.body.firstElementChild
  const a = root.firstElementChild
  const b = a.cloneNode()
  runtime = start()
  const old = withHookContext(root, () => watch(root))
  const original = old.items.value
  runCleanupFunctions(root)
  runCleanupFunctions(root)
  runtime.stop()
  root.remove()
  document.body.append(root)
  runtime = start()
  const fresh = withHookContext(root, () => watch(root))
  fresh.scan.mockClear()

  root.append(b)
  await Promise.resolve()
  expect(fresh.items.value).toEqual([a, b])
  a.remove()
  await Promise.resolve()
  expect(fresh.item.value).toBe(b)
  expect(fresh.items.value).toEqual([b])
  expect(fresh.notify).toHaveBeenCalledTimes(2)
  expect.soft(old.notify).not.toHaveBeenCalled()
  expect.soft(fresh.scan).toHaveBeenCalledTimes(2)
  expect(old.items.value).toBe(original)
  expect(old.item.value).toBe(a)
})

it('removes only the departing owner’s watchers on a shared root, including pending removals', async () => {
  document.body.innerHTML = `
    <div><i demo-item></i><i demo-item></i></div>
    <aside use-watch-list></aside>
    <aside use-watch-list></aside>`
  const [root, first, second] = document.body.children
  const mounted = new Map()
  registerHook(function useWatchList(el) {
    mounted.set(el, watch(root))
  })
  const standalone = watch(root)
  runtime = start()
  const old = mounted.get(first)
  const sibling = mounted.get(second)
  old.scan.mockClear()

  root.firstElementChild.remove()
  first.remove()
  await Promise.resolve()
  expect(sibling.items.value).toEqual([root.firstElementChild])
  expect(standalone.items.value).toEqual([root.firstElementChild])
  expect.soft(old.notify).not.toHaveBeenCalled()
  expect.soft(old.scan).toHaveBeenCalledTimes(2)

  document.body.append(first)
  await Promise.resolve()
  const fresh = mounted.get(first)
  expect(fresh).not.toBe(old)
  root.insertAdjacentHTML('beforeend', '<i demo-item></i>')
  await Promise.resolve()
  expect(fresh.notify).toHaveBeenCalledOnce()
  expect(old.notify).not.toHaveBeenCalled()
  expect(sibling.notify).toHaveBeenCalledTimes(2)
  expect(standalone.notify).toHaveBeenCalledTimes(2)
})

it('preserves registration order across nested roots when one owner is cleaned mid-notification', async () => {
  document.body.innerHTML = '<div><section><i demo-item></i></section></div>'
  const outer = document.body.firstElementChild
  const inner = outer.firstElementChild
  const calls = []
  runtime = start()
  watch(outer).items.subscribe(() => {
    calls.push('outer')
    runCleanupFunctions(inner)
  })
  withHookContext(inner, () => watch(inner)).items.subscribe(() => calls.push('disposed'))
  watch(inner).items.subscribe(() => calls.push('inner'))
  watch(outer).items.subscribe(() => calls.push('last'))
  inner.append(inner.firstElementChild.cloneNode())
  await Promise.resolve()
  expect(calls).toEqual(['outer', 'inner', 'last'])
})

it('keeps live watchers through stop alone and retires them on observed root removal', async () => {
  document.body.innerHTML = '<div><i demo-item></i></div><aside></aside>'
  const [root, owner] = document.body.children
  runtime = start()
  const owned = withHookContext(owner, () => watch(root))
  const standalone = watch(root)

  runtime.stop()
  runtime.stop()
  runtime = start()
  root.append(root.firstElementChild.cloneNode())
  await Promise.resolve()
  expect(owned.notify).toHaveBeenCalledOnce()
  expect(standalone.notify).toHaveBeenCalledOnce()

  root.remove()
  await Promise.resolve()
  document.body.append(root)
  await Promise.resolve()
  const replacement = watch(root)
  runCleanupFunctions(owner)
  root.firstElementChild.remove()
  await Promise.resolve()
  expect(replacement.notify).toHaveBeenCalledOnce()
  expect(owned.notify).toHaveBeenCalledOnce()
  expect(standalone.notify).toHaveBeenCalledOnce()
})

it('skips later eager scans if an earlier subscriber already moved the affected child away', async () => {
  document.body.innerHTML = '<div><i demo-item></i></div>'
  const root = document.body.firstElementChild
  const added = root.firstElementChild.cloneNode()
  runtime = start()
  watch(root).items.subscribe(() => added.remove())
  const sibling = watch(root)
  root.append(added)
  await Promise.resolve()
  await Promise.resolve()
  expect(sibling.notify).not.toHaveBeenCalled()
})

it.each(['source', 'destination'])('preserves the first mount position after a subscriber moves a child (%s first)', async first => {
  document.body.innerHTML = '<div><i demo-item></i></div><div><i demo-item></i></div>'
  const [left, right] = document.body.children
  const a = left.firstElementChild
  const b = right.firstElementChild
  const roots = first === 'source' ? [left, right] : [right, left]
  for (const root of roots) lists.set(root, watch(root))
  const source = lists.get(left)
  const destination = lists.get(right)
  const child = a.cloneNode()
  child.setAttribute('use-record-index', '')
  source.items.subscribe(() => {
    if (child.parentElement === left) right.append(child)
  })
  registerHook(function useRecordIndex(el) {
    const position = lists.get(el.parentElement).items.value.indexOf(el) + 1
    el.dataset.initialPosition ??= String(position)
    el.textContent = String(position)
    return () => {}
  })
  runtime = start()
  left.append(child)
  await Promise.resolve()
  await Promise.resolve()

  // The original ordered iteration never revisited an earlier registration.
  expect(child.dataset.initialPosition).toBe(first === 'source' ? '2' : '0')
  expect(child.textContent).toBe('2')
  expect(source.items.value).toEqual([a])
  expect(destination.items.value).toEqual([b, child])
  expect(destination.notify).toHaveBeenCalledTimes(first === 'source' ? 3 : 2)
})

it('continues in registration order when a subscriber moves an ancestor and adds a watcher', async () => {
  document.body.innerHTML = `
    <main>
      <div><section><i demo-item></i></section></div>
      <div><i demo-item></i></div>
    </main>`
  const outer = document.body.firstElementChild
  const [left, right] = outer.children
  const section = left.firstElementChild
  const calls = []
  runtime = start()
  const source = watch(left)
  const destination = watch(right)
  const common = watch(outer)
  source.items.subscribe(() => {
    calls.push('source')
    if (section.parentElement !== left) return
    right.append(section)
    watch(right).items.subscribe(() => calls.push('late'))
  })
  destination.items.subscribe(() => calls.push('destination'))
  common.items.subscribe(() => calls.push('common'))
  section.append(section.firstElementChild.cloneNode())
  await Promise.resolve()
  expect(calls).toEqual(['source', 'destination', 'common', 'late'])
  await Promise.resolve()
  expect(destination.items.value).toEqual(useChildren(right, 'demo').items)
  expect(source.items.value).toEqual([])
})
