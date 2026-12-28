import {
  isEventTarget,
  isEventTargetArray,
  isNonEmptyObject,
  isFunction,
  isSignal,
  isNil,
  isEmptyArray,
  isNonEmptyArray
} from '../utils/type-guards.js'
import { getCurrentContext, queueEffect, runCleanup } from '../core/hookContext.js'
import { logger } from '../utils/logger.js'

// Keep the returned function outside the binding's scope so a saved disposer
// releases the effect, owner cleanup set and targets on its first call.
const createDisposer = (cleanup) => () => {
  const run = cleanup
  cleanup = undefined
  run?.()
}

/**
 * Hook for adding event listeners with automatic cleanup
 * @param {EventTarget|EventTarget[]|null|undefined} elementOrElements - The element(s) to attach events to (HTMLElement, Document, Window, array of these, or null/undefined)
 * @param {Record<string, (event: Event, index: number) => void | {value: (event: Event, index: number) => void, subscribe: Function}>} eventMap - Object mapping event names to handlers or signals containing handlers
 * @returns {Function} Idempotent cleanup that removes listeners and stops reactive updates
 */
export const useEvents = (elementOrElements, eventMap, deps = []) => {

  if (isNil(elementOrElements)) {
    logger.info('[HookTML] useEvents called with null/undefined element, skipping event registration')
    return () => { } // Return no-op cleanup function
  }

  if (isEmptyArray(elementOrElements)) {
    logger.info('[HookTML] useEvents called with empty array, skipping event registration')
    return () => { } // Return no-op cleanup function
  }

  const isValidSingle = isEventTarget(elementOrElements)
  const isValidArray = isEventTargetArray(elementOrElements)

  if (!isValidSingle && !isValidArray) {
    throw new Error('[HookTML] useEvents requires an EventTarget or array of EventTargets as first argument')
  }

  const elements = isValidArray ? elementOrElements : [elementOrElements]

  if (!isNonEmptyObject(eventMap)) {
    throw new Error('[HookTML] useEvents requires a non-empty object mapping event names to listeners')
  }

  const implicitDeps = Object.values(eventMap).filter(isSignal)
  const allDeps = implicitDeps.concat(deps)

  // Maps event names to per-element wrapper functions (parallel to `elements`)
  const currentHandlers = new Map()
  let rolledBack = false

  const removeEventListeners = () => {
    currentHandlers.forEach((wrappers, eventName) => {
      elements.forEach((element, index) => {
        // One broken target must not strand the rest of a failed setup.
        if (rolledBack) runCleanup(() => element.removeEventListener(eventName, wrappers[index]))
        else element.removeEventListener(eventName, wrappers[index])
      })
    })
    currentHandlers.clear()
  }

  const updateEventListeners = () => {
    removeEventListeners()

    const validHandlers = Object.entries(eventMap)
      .map(([eventName, handlerOrSignal]) => [
        eventName,
        isSignal(handlerOrSignal) ? handlerOrSignal.value : handlerOrSignal
      ])
      .filter(([eventName, handler]) => {
        if (!isFunction(handler)) {
          logger.warn(`Event handler for '${eventName}' is not a function, skipping`)
          return false
        }

        return true
      })

    validHandlers.forEach(([eventName, handler]) => {
      const wrappers = elements.map((element, index) => {
        /**
         * @param {Event} event
         */
        const handlerWithIndex = (event) => {
          // A target that refused removal must still be inert.
          if (!rolledBack) handler(event, index)
        }

        element.addEventListener(eventName, handlerWithIndex)

        return handlerWithIndex
      })

      currentHandlers.set(eventName, wrappers)
    })
  }

  updateEventListeners()

  // A reactive update replaces listeners. Disposal ends the whole binding.
  const cancel = isNonEmptyArray(allDeps) ? queueEffect(updateEventListeners, allDeps) : undefined
  const context = getCurrentContext()
  const cleanups = context?.cleanups
  const dispose = createDisposer(() => {
    cleanups?.delete(dispose)
    removeEventListeners()
    cancel?.()
  })
  if (context) {
    cleanups.add(dispose)
    context.eventDisposers ??= []
    context.eventDisposers.push(() => {
      rolledBack = true
      dispose()
    })
  }
  return dispose
}
