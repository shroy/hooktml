import { scanComponents, initializeComponents } from './scanComponents.js'
import { lifecycleManager } from './initialization.js'
import { getCurrentContext, runCleanupFunctions } from './hookContext.js'
import { isEmptyArray, isHTMLElement, isNonEmptyArray } from '../utils/type-guards.js'
import { getConfig } from './config.js'
import { tryCatch } from '../utils/try-catch.js'
import { getRegisteredHooks } from './hookRegistry.js'
import { getRegisteredComponentNames } from './registry.js'
import { camelToKebab } from '../utils/strings.js'
import { processElementHooks } from './scanDirectives.js'
import { logger } from '../utils/logger.js'
import { clearHookInstances } from './hookInstanceRegistry.js'

/**
 * @typedef {Object} ElementObserverDelegate
 * @property {(root: Element) => HTMLElement[]} matchElements - Function to find matching elements
 * @property {(element: HTMLElement) => void} addElement - Function to process a new element  
 * @property {(element: HTMLElement) => void} removeElement - Function to clean up a removed element
 */

/**
 * @typedef {Object} MutableObserverState
 * @property {Element} root - Root element to observe
 * @property {ElementObserverDelegate} delegate - Delegate for element matching/processing
 * @property {Set<HTMLElement>} elements - Set of currently tracked elements
 * @property {boolean} started - Whether observation is active
 * @property {() => void} stop - Disconnect and discard pending mutations
 */

/** Collect each affected HTML element and its descendants in DOM order. */
const mutationElements = nodes => Array.from(nodes || [])
  .filter(isHTMLElement)
  .flatMap(element => [element, ...Array.from(element.getElementsByTagName('*')).filter(isHTMLElement)])

/**
 * Processes a mutation record
 * @param {MutableObserverState} state - Observer state
 * @param {MutationRecord} mutation - Mutation record to process
 * @param {Set<ChildrenWatcher>} pendingRemovals - Watchers awaiting a former-parent scan
 */
const processMutation = (state, mutation, pendingRemovals) => {
  const removedElements = mutationElements(mutation.removedNodes)

  // Clean up removed elements
  removedElements.forEach(element => {
    // A synchronous scan can mount components or directives before the observer sees the insertion.
    if (state.elements.has(element) || lifecycleManager.stateManager.hasState(element)) {
      state.delegate.removeElement(element)
      state.elements.delete(element)
    }

    childrenWatchers.get(element)?.forEach(slot => slot.get(element).dispose())
  })

  const addedElements = mutationElements(mutation.addedNodes)

  // A detached child can no longer identify its former ancestors. Only
  // invalidate the scopes that could see children of its former parent.
  const parent = mutation.target
  if (removedElements.length && isHTMLElement(parent)) {
    watchersFor(parent).forEach(watcher => {
      const root = watcher.element
      for (let node = parent; node !== root; node = node.parentElement) {
        if (node.hasAttribute(`use-${watcher.prefix}`)) return
      }
      pendingRemovals.add(watcher)
    })
  }

  // Trigger children watchers for all affected elements
  const affectedElements = [...removedElements, ...addedElements]
  if (isNonEmptyArray(affectedElements)) {
    triggerChildrenWatchers(affectedElements, pendingRemovals)
  }

  // Refresh skips existing matches. Only a new attribute can add a directive
  // here. A setup that writes its own value and throws must not retry in a loop.
  const { target, attributeName, oldValue } = mutation
  if (attributeName && oldValue === null && state.elements.has(target) && target.isConnected &&
      attributeName.startsWith(`${getConfig().formattedPrefix}use-`)) {
    processElementHooks(target, attributeName)
  }

  // Refresh to handle added nodes and attribute changes
  refresh(state)
}

/**
 * Refreshes the element tracking
 * @param {MutableObserverState} state - Observer state
 * @param {boolean} startup - Scan all matches and leave removals to mutation delivery
 */
const refresh = (state, startup = false) => {
  if (!state.started) return

  const matched = new Set(state.delegate.matchElements(state.root))

  // Remove elements that no longer match
  const elementsToRemove = startup ? [] : Array.from(state.elements).filter(el => !matched.has(el))
  elementsToRemove.forEach(element => {
    state.delegate.removeElement(element)
    state.elements.delete(element)
  })

  // Add new elements
  const elementsToAdd = startup ? matched : Array.from(matched).filter(el => !state.elements.has(el))
  elementsToAdd.forEach(element => {
    state.delegate.addElement(element)
    state.elements.add(element)
  })
}

/**
 * Creates an element observer with StimulusJS-style element tracking
 * @param {Element} root - Root element to observe
 * @param {ElementObserverDelegate} delegate - Delegate for element operations
 * @returns {MutableObserverState} Active observer
 */
const createElementObserver = (root, delegate) => {
  /** @type {MutableObserverState} */
  const state = {
    root,
    delegate,
    elements: new Set(),
    started: true,
    stop() {
      // disconnect() also discards undelivered records.
      mutationObserver.disconnect()
      state.started = false
    }
  }

  const mutationObserver = new MutationObserver((mutations) => {
    if (state.started) {
      const pendingRemovals = new Set()
      mutations.forEach(mutation => processMutation(state, mutation, pendingRemovals))
      pendingRemovals.forEach(watcher => {
        notifyChildrenWatcher(watcher, true)
      })
    }
  })

  mutationObserver.observe(root, {
    attributes: true,
    attributeOldValue: true,
    childList: true,
    subtree: true
  })

  return state
}

/**
 * Creates a selector for hook directives
 * @param {string[]} hookNames - Array of hook names  
 * @param {string} prefix - Attribute prefix
 * @returns {string} CSS selector
 */
const createHookSelector = (hookNames, prefix = '') => {
  if (!hookNames.length) return ''
  const attributeNames = hookNames.map(name => `[${prefix}${camelToKebab(name)}]`)
  return attributeNames.join(', ')
}

/**
 * Creates a selector for components
 * @param {string[]} componentNames - Array of component names
 * @param {string} prefix - Attribute prefix  
 * @returns {string} CSS selector
 */
const createComponentSelector = (componentNames, prefix = '') => {
  if (!componentNames.length) return ''
  const classSelector = componentNames.map(name => `.${name}`).join(', ')
  const useComponentSelector = componentNames
    .map(name => `[${prefix}use-component="${name}"]`)
    .join(', ')
  return `${classSelector}, ${useComponentSelector}`
}

/**
 * Creates the HookTML delegate for element observation
 * @returns {ElementObserverDelegate} Delegate instance
 */
const createHookTMLDelegate = () => {
  /**
   * Matches elements with hook directives or component tags
   * @param {Element} root - Root element to search in
   * @returns {HTMLElement[]} - Array of matching elements
   */
  const matchElements = (root) => {
    const { formattedPrefix } = getConfig()
    const hooks = getRegisteredHooks()
    const hookNames = Array.from(hooks.keys())
    const componentNames = getRegisteredComponentNames()

    // Create selectors for hooks and components
    const selectors = []

    if (isNonEmptyArray(hookNames)) {
      selectors.push(createHookSelector(hookNames, formattedPrefix))
    }

    if (isNonEmptyArray(componentNames)) {
      selectors.push(createComponentSelector(componentNames, formattedPrefix))
    }

    if (isEmptyArray(selectors)) {
      return []
    }

    // Find all matching elements
    return Array.from(root.querySelectorAll(selectors.join(', ')))
      .filter(isHTMLElement)
  }

  /**
   * Processes a new element by applying hooks and initializing components
   * @param {HTMLElement} element - Element to process
   */
  const addElement = (element) => {
    tryCatch({
      fn: () => {
        // Process hooks on this specific element
        const { formattedPrefix } = getConfig()
        const hooks = getRegisteredHooks()
        const hookNames = Array.from(hooks.keys())

        if (isNonEmptyArray(hookNames)) {
          const hookSelector = createHookSelector(hookNames, formattedPrefix)
          if (element.matches(hookSelector)) {
            processElementHooks(element)
          }
        }

        // Process components
        const componentNames = getRegisteredComponentNames()
        if (isNonEmptyArray(componentNames)) {
          const componentSelector = createComponentSelector(componentNames, formattedPrefix)
          if (element.matches(componentSelector)) {
            const foundComponents = scanComponents().filter(comp => comp.element === element)
            if (isNonEmptyArray(foundComponents)) {
              initializeComponents(foundComponents)
            }
          }
        }
      },
      onError: (error) => {
        if (getConfig().debug) {
          logger.error('Error processing element:', error)
        }
      }
    })
  }

  /**
   * Cleans up a removed element
   * @param {HTMLElement} element - Element to clean up
   */
  const removeElement = (element) => {
    tryCatch({
      fn: () => {
        lifecycleManager.executeTeardowns(element)
        runCleanupFunctions(element)
        clearHookInstances(element)
      },
      onError: (error) => {
        if (getConfig().debug) {
          logger.error('Error removing element:', error)
        }
      }
    })
  }

  return { matchElements, addElement, removeElement }
}

/**
 * @typedef {Object} ChildrenWatcher
 * @property {HTMLElement} element - The element being watched
 * @property {WeakMap<HTMLElement, ChildrenWatcher>} slot - Registration in the root set
 * @property {number} order - Registration order across nested roots
 * @property {() => void} dispose - Remove this registration
 * @property {string} prefix - The prefix for child elements
 * @property {(removalOnly: boolean) => void} callback - Callback to execute when children change
 */

// The root and its owner can have different lifetimes. The owner's disposer
// can hold a slot and its set, but neither should keep the watched DOM alive.
/** @type {WeakMap<HTMLElement, Set<WeakMap<HTMLElement, ChildrenWatcher>>>} */
const childrenWatchers = new WeakMap()
let watcherOrder = 0

// Look up only the affected path. Nested roots can register in either order.
const watchersFor = (element, visited = new Set()) => {
  const matches = []
  if (!watcherOrder || !element.isConnected) return matches
  for (let node = element; node && !visited.has(node); node = node.parentElement) {
    visited.add(node)
    childrenWatchers.get(node)?.forEach(slot => matches.push(slot.get(node)))
  }
  return matches.sort((a, b) => a.order - b.order)
}

/**
 * Registers a watcher for children changes on an element
 * @param {HTMLElement} element - The element to watch
 * @param {string} prefix - The prefix for child elements
 * @param {(removalOnly: boolean) => void} callback - Callback to execute when children change
 */
export const registerChildrenWatcher = (element, prefix, callback) => {
  const watchers = childrenWatchers.get(element) || new Set()
  childrenWatchers.set(element, watchers)
  const slot = new WeakMap()
  const cleanups = getCurrentContext()?.cleanups
  const dispose = () => {
    watchers.delete(slot)
    cleanups?.delete(dispose)
  }
  slot.set(element, { element, prefix, callback, order: ++watcherOrder, dispose, slot })
  watchers.add(slot)
  cleanups?.add(dispose)
}

/**
 * Triggers children watchers for elements that may have changed
 * @param {HTMLElement[]} elements - Elements that may have changed
 * @param {Set<ChildrenWatcher>} pendingRemovals - Watchers awaiting a former-parent scan
 */
const triggerChildrenWatchers = (elements, pendingRemovals) => {
  const visited = new Set()
  const triggered = new Set()
  for (const element of elements) {
    let order = 0
    while (order < watcherOrder) {
      const watcher = watchersFor(element, visited).find(w => w.order > order && !triggered.has(w))
      if (!watcher) break
      order = watcher.order
      triggered.add(watcher)
      pendingRemovals.delete(watcher)
      notifyChildrenWatcher(watcher, false)
      // A subscriber can move any ancestor or register a later watcher.
      // Resume in registration order on the current path before mounting.
      visited.clear()
    }
  }
}

/**
 * @param {ChildrenWatcher} watcher
 * @param {boolean} removalOnly
 */
const notifyChildrenWatcher = (watcher, removalOnly) => {
  // Teardown can happen during an earlier callback or before a pending removal.
  if (!childrenWatchers.get(watcher.element)?.has(watcher.slot)) return
  tryCatch({
    fn: () => watcher.callback(removalOnly),
    onError: (error) => {
      if (getConfig().debug) {
        logger.error('Error in children watcher callback:', error)
      }
    }
  })
}

/**
 * Creates a DOM observer for HookTML
 * @returns {Object} Observer instance with start/stop methods
 */
export const createObserver = () => {
  let elementObserver
  let generation = 0

  const stop = () => {
    elementObserver?.stop()
    elementObserver = null
    generation++
    logger.log('DOM Observer stopped')
  }

  const start = (scan) => {
    // Share the live observer and its queued records, even during setup.
    const root = document.documentElement
    const first = !elementObserver || elementObserver.root !== root
    if (first) {
      // A failed observe() must leave the live session and its queue intact.
      const next = createElementObserver(root, createHookTMLDelegate())
      if (elementObserver) stop()
      elementObserver = next
    }

    // A stale handle must neither stop a restart nor retain the old tracked elements.
    const session = generation
    const stopSession = () => {
      if (session === generation) stop()
    }

    try {
      refresh(elementObserver, true)
      logger.log('DOM observation started')
      scan?.()
    } catch (error) {
      if (first) stopSession()
      throw error
    }
    return stopSession
  }

  return { start, stop }
}
