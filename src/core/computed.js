import { logger } from '../utils/logger.js'
import { tryCatch } from '../utils/try-catch.js'
import { isSignal, isFunction, isUndefined } from '../utils/type-guards.js'

/**
 * Singleton class for managing computed signal dependency tracking
 */
class ComputedTracker {
  /** @type {ComputedTracker | null} */
  static instance = null

  constructor() {
    /** @type {Function | null} */
    this.currentTracker = null
    /** @type {Set<object>} */
    this.computingSignals = new Set()
  }

  /** @returns {ComputedTracker} */
  static getInstance() {
    if (!this.instance) {
      this.instance = new ComputedTracker()
    }
    return this.instance
  }

  trackDependency(signalInstance) {
    if (this.currentTracker && isFunction(this.currentTracker)) {
      this.currentTracker(signalInstance)
    }
  }

  startTracking(trackerFn) {
    const previousTracker = this.currentTracker
    this.currentTracker = trackerFn
    return () => {
      this.currentTracker = previousTracker
    }
  }

  isComputing(signal) {
    return this.computingSignals.has(signal)
  }

  markAsComputing(signal) {
    this.computingSignals.add(signal)
  }

  markAsComplete(signal) {
    this.computingSignals.delete(signal)
  }
}

const tracker = ComputedTracker.getInstance()
const computedStates = new WeakMap()

// Reading a cached parent can close a cycle without re-entering its getter.
const dependsOn = (dependency, target) => {
  const seen = new Set([dependency])
  for (const current of seen) {
    if (current === target) return true
    computedStates.get(current)?.dependencies.forEach(next => seen.add(next))
  }
  return false
}

export const trackDependency = (signalInstance) => {
  tracker.trackDependency(signalInstance)
}

// Set up global tracking for signals to avoid circular imports
if (!isUndefined(globalThis)) {
  globalThis.__HOOKTML_TRACK_SIGNAL__ = trackDependency
}

/**
 * Creates a computed signal that automatically tracks dependencies
 * 
 * @template T
 * @param {() => T} computeFn - Function that computes the value
 * @returns {{
 *   value: T,
 *   subscribe: (callback: (newValue: T) => void) => (() => void),
 *   destroy: () => void,
 *   toString: () => string
 * }} A read-only computed signal
 */
export const computed = (computeFn) => {
  if (!isFunction(computeFn)) {
    throw new Error('[HookTML] computed() requires a function')
  }

  const state = {
    value: /** @type {T | undefined} */ (undefined),
    hasValue: false,
    isStale: true,
    isComputing: false,
    recovery: null,
    dependencies: new Set(),
    subscribers: new Set(),
    notificationScheduled: false
  }

  let failed = false
  const unsubscribeFunctions = new Set()

  const cleanupDependencies = () => {
    unsubscribeFunctions.forEach(fn => fn())
    unsubscribeFunctions.clear()
    state.dependencies.clear()
  }

  // Schedule notification to break recursion cycle
  const scheduleNotification = () => {
    if (state.notificationScheduled || state.subscribers.size === 0) return
    
    state.notificationScheduled = true
    queueMicrotask(() => {
      state.notificationScheduled = false
      
      if (state.subscribers.size > 0) {
        let newValue
        try {
          newValue = computedSignal.value
        } catch (error) {
          logger.error('Error recomputing signal:', error)
          return
        }

        state.subscribers.forEach(callback => {
          tryCatch({
            fn: () => callback(newValue),
            onError: (error) => {
              logger.error('Error in computed subscriber:', error)
            }
          })
        })
      }
    })
  }

  const computedSignal = {
    get value() {
      // Return cached value if still valid
      if (!state.isStale && state.hasValue) {
        // Track this computed as a dependency for other computeds
        trackDependency(computedSignal)
        return /** @type {T} */ (state.value)
      }

      // Prevent infinite recursion
      if (state.isComputing) {
        throw new Error('[HookTML] Circular dependency detected in computed signal')
      }

      // Clean up old dependencies
      cleanupDependencies()

      // Start computing
      state.isComputing = true
      
      // Track new dependencies
      const newDependencies = new Set()
      const retrying = failed
      failed = false
      let recovery = null
      const stopTracking = tracker.startTracking((dependency) => {
        if (isSignal(dependency) && !newDependencies.has(dependency)) {
          // Check both a retry reading a cached parent and a fallback reading
          // the recovered computed later. Ordinary reads keep their timing.
          const input = computedStates.get(dependency)
          const retained = state.recovery?.has(dependency)
          if (input && (retrying || input.recovery || retained)) {
            if (!retained && dependsOn(dependency, computedSignal)) {
              throw new Error('[HookTML] Circular dependency detected in computed signal')
            }
            recovery ??= new Set()
            recovery.add(dependency)
          }
          newDependencies.add(dependency)
          
          // Subscribe to dependency changes
          const unsubscribe = dependency.subscribe(() => {
            // A failed attempt stays stale but can retry on the next change.
            if (!state.isStale || failed) scheduleNotification()
            state.isStale = true
          })
          unsubscribeFunctions.add(unsubscribe)
        }
      })

      try {
        const result = computeFn()
        state.dependencies = newDependencies
        state.recovery = recovery
        state.value = result
        state.hasValue = true
        state.isStale = false
        return result
      } catch (error) {
        state.recovery = null
        failed = true
        throw error
      } finally {
        stopTracking()
        state.isComputing = false
        if (!failed) trackDependency(computedSignal)
      }
    },

    set value(newValue) {
      throw new Error('[HookTML] Cannot assign to computed signal. Computed signals are read-only.')
    },

    subscribe(callback) {
      if (!isFunction(callback)) {
        throw new Error('[HookTML] Computed subscribers must be functions')
      }

      state.subscribers.add(callback)

      return () => {
        state.subscribers.delete(callback)
      }
    },

    destroy() {
      cleanupDependencies()
      state.recovery = null
      failed = false
      state.subscribers.clear()
      state.hasValue = false
      state.isStale = true
      state.notificationScheduled = false
    },

    toString() {
      const deps = state.dependencies.size
      const stale = state.isStale ? ' (stale)' : ''
      return `Computed(${state.hasValue ? state.value : 'uncomputed'}, ${deps} deps${stale})`
    }
  }

  computedStates.set(computedSignal, state)
  return computedSignal
} 
