import { afterEach, expect, it, vi } from 'vitest'
import { expectLoggedError } from './setup.js'
import { computed } from '../core/computed.js'
import { signal } from '../core/signal.js'

afterEach(() => vi.restoreAllMocks())

it('retries a failed computation and tracks the successful dependencies', () => {
  const ready = signal(false)
  const source = signal(2)
  const value = computed(() => {
    if (!ready.value) throw new Error('not ready')
    return source.value * 2
  })

  expect(() => value.value).toThrow('not ready')
  ready.value = true
  expect(value.value).toBe(4)
  source.value = 3
  expect(value.value).toBe(6)
})

it('propagates the original error on each failed read', () => {
  const errors = [new Error('first'), { reason: 'second' }]
  const compute = vi.fn()
    .mockImplementationOnce(() => { throw errors[0] })
    .mockImplementationOnce(() => { throw errors[1] })
  const value = computed(compute)

  for (const error of errors) {
    let thrown
    try {
      value.value
    } catch (cause) {
      thrown = cause
    }
    expect(thrown).toBe(error)
  }
  expect(compute).toHaveBeenCalledTimes(2)
})

it('does not subscribe to unrelated reads after a failure', () => {
  const broken = computed(() => { throw new Error('failed') })
  expect(() => broken.value).toThrow('failed')

  const unrelated = signal(0)
  const subscribe = vi.spyOn(unrelated, 'subscribe')
  expect(unrelated.value).toBe(0)
  expect(subscribe).not.toHaveBeenCalled()
})

it('restores the outer tracker when it catches an inner failure', () => {
  const fallback = signal(5)
  const inner = computed(() => { throw new Error('failed') })
  const outer = computed(() => {
    try {
      return inner.value
    } catch {
      return fallback.value
    }
  })

  expect(outer.value).toBe(5)
  fallback.value = 6
  expect(outer.value).toBe(6)
})

it('detects a real cycle and recovers when the cycle is broken', () => {
  const cyclic = signal(true)
  const a = computed(() => cyclic.value ? b.value : 1)
  const b = computed(() => a.value + 1)

  expect(() => a.value).toThrow('Circular dependency')
  cyclic.value = false
  expect(b.value).toBe(2)
})

it('reports a queued failure and publishes only the next successful batch', async () => {
  const error = new Error('negative')
  const source = signal(1)
  const value = computed(() => {
    if (source.value < 0) throw error
    return source.value * 2
  })
  const subscriber = vi.fn()
  value.subscribe(subscriber)
  expect(value.value).toBe(2)

  source.value = -1
  await Promise.resolve()
  expectLoggedError('Error recomputing signal:', error)
  expect(subscriber).not.toHaveBeenCalled()

  source.value = 2
  source.value = 3
  expect(subscriber).not.toHaveBeenCalled()
  await Promise.resolve()
  expect(subscriber.mock.calls).toEqual([[6]])
})

it('retries a failed first read only on a changed dependency while subscribed', async () => {
  const source = signal(0)
  const compute = vi.fn(() => {
    if (!source.value) throw new Error('not ready')
    return source.value
  })
  const value = computed(compute)
  const subscriber = vi.fn()
  value.subscribe(subscriber)
  expect(compute).not.toHaveBeenCalled()
  expect(() => value.value).toThrow('not ready')

  source.value = 0
  await Promise.resolve()
  expect(compute).toHaveBeenCalledTimes(1)
  source.value = 1
  await Promise.resolve()
  expect(subscriber.mock.calls).toEqual([[1]])
})

it('replaces failed dependencies after recovery and cancels dispatch on unsubscribe', async () => {
  const ready = signal(false)
  const fallback = signal('loading')
  const source = signal(1)
  const compute = vi.fn(() => {
    if (!ready.value) throw fallback.value
    return source.value
  })
  const value = computed(compute)
  const subscriber = vi.fn()
  const unsubscribe = value.subscribe(subscriber)
  expect(() => value.value).toThrow('loading')

  ready.value = true
  await Promise.resolve()
  fallback.value = 'unused'
  await Promise.resolve()
  expect(compute).toHaveBeenCalledTimes(2)
  expect(subscriber.mock.calls).toEqual([[1]])

  source.value = 2
  unsubscribe()
  await Promise.resolve()
  expect(compute).toHaveBeenCalledTimes(2)
  expect(value.value).toBe(2)
})

it('does not retry a persistent failure from writes during computation', async () => {
  const error = new Error('failed')
  const source = signal(0)
  const compute = vi.fn(() => {
    // Bound writes so even a broken scheduler cannot loop forever in this test.
    if (source.value < 5) source.value++
    throw error
  })
  const value = computed(compute)
  const subscriber = vi.fn()
  const unsubscribe = value.subscribe(subscriber)
  expect(() => value.value).toThrow('failed')
  await Promise.resolve()
  expect(compute).toHaveBeenCalledTimes(1)

  source.value = 2
  await Promise.resolve()
  await Promise.resolve()
  expectLoggedError('Error recomputing signal:', error)
  expect(compute).toHaveBeenCalledTimes(2)
  expect(subscriber).not.toHaveBeenCalled()

  unsubscribe()
  source.value = 4
  await Promise.resolve()
  expect(compute).toHaveBeenCalledTimes(2)
})

it('retries a failed inner read when the tracked fallback changes', async () => {
  const ready = signal(false)
  const fallback = signal(5)
  const inner = computed(() => {
    if (!ready.value) throw new Error('loading')
    return 10
  })
  const outer = computed(() => {
    try {
      return inner.value
    } catch {
      return fallback.value
    }
  })
  const subscriber = vi.fn()
  outer.subscribe(subscriber)
  expect(outer.value).toBe(5)
  fallback.value = 6
  await Promise.resolve()
  expect(subscriber.mock.calls).toEqual([[6]])

  ready.value = true
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(subscriber.mock.calls).toEqual([[6]])
  fallback.value = 7
  await Promise.resolve()
  expect(subscriber.mock.calls).toEqual([[6], [10]])
  fallback.value = 8
  await Promise.resolve()
  expect(subscriber).toHaveBeenCalledTimes(2)
})

it.each([false, true])('does not subscribe a fallback to a failed read (direct subscriber: %s)', async (direct) => {
  const ready = signal(false)
  let attempts = 0
  const inner = computed(() => {
    // Drop the back edge if a regression would otherwise starve the event loop.
    if (++attempts > 10) return 0
    if (!ready.value) throw new Error('loading')
    return outer.value
  })
  const outer = computed(() => {
    try {
      return inner.value
    } catch {
      return 7
    }
  })
  const onOuter = vi.fn()
  const onInner = vi.fn()
  const unsubscribe = outer.subscribe(onOuter)
  if (direct) inner.subscribe(onInner)
  expect(outer.value).toBe(7)
  ready.value = true
  await Promise.resolve()
  unsubscribe()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(attempts).toBe(direct ? 2 : 1)
  expect(onInner.mock.calls).toEqual(direct ? [[7]] : [])
  expect(onOuter).not.toHaveBeenCalled()
})

it('does not close the cycle when a fallback changes after a direct retry', async () => {
  const ready = signal(0)
  const fallback = signal(7)
  let attempts = 0
  const inner = computed(() => {
    if (++attempts > 10) return 0
    if (!ready.value) throw new Error('loading')
    return outer.value
  })
  const outer = computed(() => {
    try {
      return inner.value
    } catch {
      return fallback.value
    }
  })
  const subscriber = vi.fn()
  inner.subscribe(subscriber)
  expect(outer.value).toBe(7)
  ready.value = 1
  await Promise.resolve()
  // A subsequent successful read preserves the relationship and still notifies.
  ready.value = 2
  await Promise.resolve()
  expect(subscriber.mock.calls).toEqual([[7], [7]])

  fallback.value = 8
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(attempts).toBe(4)
  expect(subscriber.mock.calls).toEqual([[7], [7], [8]])
})

it('rejects a recovery that reads a cached dependent and can retry again', async () => {
  const mode = signal('initial')
  const error = new Error('loading')
  let attempts = 0
  const inner = computed(() => {
    if (++attempts > 10) return 0
    if (mode.value === 'loading') throw error
    if (mode.value === 'cycle') return outer.value
    return mode.value
  })
  const middle = computed(() => inner.value)
  const outer = computed(() => middle.value)
  const subscriber = vi.fn()
  outer.subscribe(subscriber)
  expect(outer.value).toBe('initial')
  mode.value = 'loading'
  await Promise.resolve()
  expectLoggedError('Error recomputing signal:', error)

  mode.value = 'cycle'
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(attempts).toBe(3)
  expectLoggedError('Error recomputing signal:', new Error('[HookTML] Circular dependency detected in computed signal'))
  expect(subscriber).not.toHaveBeenCalled()

  mode.value = 'ready'
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(subscriber.mock.calls).toEqual([['ready']])
})

it.each([false, true])('preserves branch switch timing (earlier unrelated failure: %s)', async (failFirst) => {
  const flip = signal(false)
  const delayed = computed(() => flip.value)
  const left = computed(() => {
    if (failFirst) throw new Error('not ready')
    return flip.value ? right.value : 1
  })
  const right = computed(() => delayed.value ? 2 : left.value)
  if (failFirst) {
    expect(() => left.value).toThrow('not ready')
    failFirst = false
  }
  const calls = []
  left.subscribe(value => calls.push(['left', value]))
  right.subscribe(value => calls.push(['right', value]))
  expect(left.value).toBe(1)
  expect(right.value).toBe(1)

  flip.value = true
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(calls).toEqual([['left', 1], ['right', 2], ['left', 2]])
})

it('keeps subscriber failures separate and continues dispatching', async () => {
  const error = new Error('subscriber')
  const source = signal(1)
  const value = computed(() => source.value)
  value.subscribe(() => { throw error })
  const subscriber = vi.fn()
  value.subscribe(subscriber)
  expect(value.value).toBe(1)

  source.value = 2
  await Promise.resolve()
  expectLoggedError('Error in computed subscriber:', error)
  expect(subscriber.mock.calls).toEqual([[2]])
})
