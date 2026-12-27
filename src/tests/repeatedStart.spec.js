import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe.each(['browser', 'Node'])('%s repeated start', entry => {
  let api, runtime, observe, root

  beforeEach(async () => {
    vi.resetModules()
    api = entry === 'browser' ? await import('../../index.browser.js') : await import('../../index.js')
    document.body.innerHTML = '<div><i demo-item></i></div>'
    root = document.body.firstElementChild
    observe = vi.spyOn(MutationObserver.prototype, 'observe')
  })

  afterEach(() => {
    runtime?.stop()
    // Isolate failures even if start leaked a native observer.
    observe.mock.instances.forEach(observer => observer.disconnect())
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it('keeps queued work on start, drops it on stop and observes once on restart', async () => {
    const first = await api.start()
    const { items } = api.useChildren(root, 'demo', { signals: ['item'] })
    const notify = vi.fn()
    items.subscribe(notify)
    const append = () => root.append(root.firstElementChild.cloneNode())

    append()
    runtime = await api.start()
    await Promise.resolve()
    expect(notify).toHaveBeenCalledTimes(1)
    expect(items.value).toHaveLength(2)

    append()
    await Promise.resolve()
    expect(notify).toHaveBeenCalledTimes(2)
    expect(observe).toHaveBeenCalledOnce()

    append()
    first.stop()
    await Promise.resolve()
    append()
    await Promise.resolve()
    runtime.stop()
    append()
    await Promise.resolve()
    expect(notify).toHaveBeenCalledTimes(2)

    runtime = await api.start()
    first.stop() // A stopped handle cannot disconnect a later restart.
    append()
    await Promise.resolve()
    expect(notify).toHaveBeenCalledTimes(3)
    expect(items.value).toHaveLength(7)
    expect(observe).toHaveBeenCalledTimes(2)
  })

  it('applies new options and tracks components found by a later startup scan', async () => {
    api.registerHook(function useExisting() {})
    root.setAttribute('use-existing', '')
    root.className = 'Late'
    root.setAttribute('data-use-probe', '')
    runtime = await api.start()
    const order = []
    const cleanup = vi.fn()
    api.registerHook(function useProbe() { order.push('hook') })
    api.registerComponent(function Late() {
      order.push('component')
      return cleanup
    })
    runtime = await api.start({ attributePrefix: 'data' })
    expect(runtime.config.formattedPrefix).toBe('data-')
    expect(order).toEqual(['hook', 'component'])
    runtime.scan()
    expect(order).toHaveLength(2)
    root.remove()
    await Promise.resolve()
    expect(cleanup).toHaveBeenCalledOnce()
    expect(observe).toHaveBeenCalledOnce()
  })

  it('leaves queued teardown to the observer when starting again', async () => {
    const cleanup = vi.fn()
    api.registerHook(function useOwner() { return cleanup })
    root.setAttribute('use-owner', '')
    runtime = await api.start()
    root.remove()
    const next = api.start()
    expect(cleanup).not.toHaveBeenCalled()
    runtime = await next
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('shares observation with a start called during hook setup', async () => {
    let nested
    api.registerHook(function useNested() { nested = api.start() })
    root.setAttribute('use-nested', '')
    runtime = await api.start()
    expect(await nested).toBeDefined()
    expect(observe).toHaveBeenCalledOnce()
  })

  it('disconnects a failed first startup without losing an existing session on retry', async () => {
    const error = new Error('scan failed')
    const scan = vi.spyOn(document, 'querySelectorAll')
    api.registerHook(function useProbe() {})
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
    scan.mockImplementationOnce(() => { throw error })
    await expect(async () => api.start()).rejects.toBe(error)
    expect(disconnect).toHaveBeenCalledOnce()

    runtime = await api.start()
    scan.mockImplementationOnce(() => { throw error })
    await expect(async () => api.start()).rejects.toBe(error)
    expect(disconnect).toHaveBeenCalledOnce()
    expect(observe).toHaveBeenCalledTimes(2)
  })

  it('keeps the live session and queued records when replacement observation fails', async () => {
    runtime = await api.start()
    const { items } = api.useChildren(root, 'demo', { signals: ['item'] })
    const notify = vi.fn()
    items.subscribe(notify)
    const append = () => root.append(root.firstElementChild.cloneNode())

    append()
    const missingRoot = vi.spyOn(document, 'documentElement', 'get').mockReturnValueOnce(null)
    const retry = (async () => api.start())()
    missingRoot.mockRestore()
    expect(observe.mock.lastCall[0]).toBeNull()
    expect(observe.mock.results[1].type).toBe('throw')
    await expect(retry).rejects.toBe(observe.mock.results[1].value)
    expect(notify).toHaveBeenCalledOnce()
    expect(items.value).toHaveLength(2)

    append()
    await Promise.resolve()
    expect(notify).toHaveBeenCalledTimes(2)
    runtime.stop()
    append()
    await Promise.resolve()
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it('switches observation if the document root was replaced', async () => {
    const original = document.documentElement
    const replacement = original.cloneNode(true)
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
    runtime = await api.start()
    original.replaceWith(replacement)
    try {
      runtime = await api.start()
      expect(disconnect).toHaveBeenCalledOnce()
      expect(observe.mock.lastCall[0]).toBe(replacement)
      const list = document.body.firstElementChild
      const { items } = api.useChildren(list, 'demo', { signals: ['item'] })
      list.firstElementChild.remove()
      await Promise.resolve()
      expect(items.value).toEqual([])
    } finally {
      replacement.replaceWith(original)
    }
  })

  it('can start again after native observation fails', async () => {
    const missingRoot = vi.spyOn(document, 'documentElement', 'get').mockReturnValueOnce(null)
    await expect(async () => api.start()).rejects.toThrow()
    missingRoot.mockRestore()
    runtime = await api.start()
    expect(observe).toHaveBeenCalledTimes(2)
    const { items } = api.useChildren(root, 'demo', { signals: ['item'] })
    root.firstElementChild.remove()
    await Promise.resolve()
    expect(items.value).toEqual([])
  })
})
