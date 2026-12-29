import { afterEach, expect, it, vi } from 'vitest'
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
  const errors = [new Error('first'), new Error('second')]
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

it('publishes no failed result and resumes notifications after a successful retry', () => {
  const source = signal(1)
  const value = computed(() => {
    if (source.value < 0) throw new Error('negative')
    return source.value * 2
  })
  const subscriber = vi.fn()
  value.subscribe(subscriber)
  expect(value.value).toBe(2)

  // Capture the queued work so the test can observe its exception directly.
  const tasks = []
  vi.spyOn(globalThis, 'queueMicrotask').mockImplementation(fn => tasks.push(fn))
  source.value = -1
  expect(tasks.shift()).toThrow('negative')
  expect(subscriber).not.toHaveBeenCalled()

  source.value = 2
  expect(value.value).toBe(4)
  source.value = 3
  source.value = 4
  expect(tasks).toHaveLength(1)
  tasks.shift()()
  expect(subscriber).toHaveBeenCalledTimes(1)
  expect(subscriber).toHaveBeenCalledWith(8)
})
