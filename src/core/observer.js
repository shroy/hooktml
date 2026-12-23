import { scanComponents, initializeComponents } from './scanComponents.js'
import { lifecycleManager } from './initialization.js'
import { runCleanupFunctions } from './hookContext.js'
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
 */

/**
 * Checks if a node is an element node
 * @param {Node} node - The node to check
 * @returns {boolean} - Whether the node is an element node
 */
const isElementNode = (node) => node.nodeType === Node.ELEMENT_NODE

/**
 * @typedef {{ pending: Set<ChildrenWatcher>, notified: Set<ChildrenWatcher>, scopeChanges: MutationRecord[] }} ChildrenBatch
 */

/**
 * Processes a mutation record
 * @param {MutableObserverState} state - Observer state
 * @param {MutationRecord} mutation - Mutation record to process
 * @param {ChildrenBatch} batch - Current delivery
 */
const processMutation = (state, mutation, batch) => {
  // Handle removed nodes
  const removedNodes = mutation.removedNodes || []
  const removedElements = Array.from(removedNodes)
    .filter(node => isHTMLElement(node) && isElementNode(node))
    .flatMap(node => {
      const element = /** @type {HTMLElement} */ (node)
      const descendants = Array.from(element.getElementsByTagName('*'))
        .filter(isHTMLElement)
      return [element, ...descendants]
    })

  // Clean up removed elements
  removedElements.forEach(element => {
    if (state.elements.has(element)) {
      state.delegate.removeElement(element)
      state.elements.delete(element)
    }

    const cleanups = childrenCleanup.get(element)
    if (cleanups) {
      cleanups.forEach(cleanup => cleanup())
      childrenCleanup.delete(element)
    }
  })

  // Use the former parent, but defer removals until cleanup and initialization finish.
  if (removedElements.length && isHTMLElement(mutation.target)) {
    updateChildrenWatchers([mutation.target], batch, 'removal')
  }

  // Child hooks can read their position in the parent's signals during mount.
  const addedNodes = mutation.addedNodes || []
  const affectedElements = Array.from(addedNodes)
    .filter(node => isHTMLElement(node) && isElementNode(node))
    .flatMap(node => {
      const element = /** @type {HTMLElement} */ (node)
      const descendants = Array.from(element.getElementsByTagName('*'))
        .filter(isHTMLElement)
      return [element, ...descendants]
    })

  if (affectedElements.length) {
    updateChildrenWatchers(affectedElements, batch, 'addition')
  }

  // Refresh to handle added nodes and attribute changes
  refresh(state, batch)
}

/**
 * Refreshes the element tracking
 * @param {MutableObserverState} state - Observer state
 * @param {ChildrenBatch} [batch] - Current delivery
 */
const refresh = (state, batch) => {
  if (!state.started) return

  const matched = new Set(state.delegate.matchElements(state.root))

  // Remove elements that no longer match
  const elementsToRemove = Array.from(state.elements).filter(el => !matched.has(el))
  elementsToRemove.forEach(element => {
    state.delegate.removeElement(element)
    state.elements.delete(element)
  })

  // Add new elements
  const elementsToAdd = Array.from(matched).filter(el => !state.elements.has(el))
  elementsToAdd.forEach(element => {
    // A hook may establish a new scope after the eager parent scan.
    const parents = batch?.notified.size
      ? Array.from(batch.notified).filter(({ element: root, prefix }) =>
        root !== element && root.contains(element) && !element.hasAttribute(`use-${prefix}`))
      : null
    state.delegate.addElement(element)
    state.elements.add(element)
    parents?.forEach(watcher => {
      if (element.hasAttribute(`use-${watcher.prefix}`)) {
        batch.notified.delete(watcher)
        batch.pending.add(watcher)
      }
    })
  })
}

/**
 * Creates an element observer with StimulusJS-style element tracking
 * @param {Element} root - Root element to observe
 * @param {ElementObserverDelegate} delegate - Delegate for element operations
 * @returns {Object} Observer instance with control methods
 */
const createElementObserver = (root, delegate) => {
  /** @type {MutableObserverState} */
  const state = {
    root,
    delegate,
    elements: new Set(),
    started: false
  }

  const mutationObserver = new MutationObserver((mutations) => {
    if (state.started) {
      const scopeChanges = mutations.filter(record => record.attributeName?.startsWith('use-'))
      const batch = { scopeChanges, notified: new Set(), pending: new Set() }
      mutations.forEach(mutation => processMutation(state, mutation, batch))

      // A move within a list was already covered by its addition.
      batch.pending.forEach(watcher => {
        if (!batch.notified.has(watcher)) notifyChildrenWatcher(watcher)
      })
    }
  })

  const observe = () =>
    mutationObserver.observe(root, {
      attributes: true,
      childList: true,
      subtree: true
    })

  const disconnect = () => mutationObserver.disconnect()

  const start = () => {
    if (!state.started) {
      state.started = true
      observe()
      refresh(state)
    }
  }

  const stop = () => {
    if (state.started) {
      if (mutationObserver.takeRecords) {
        mutationObserver.takeRecords()
      }
      disconnect()
      state.started = false
    }
  }

  const pause = (callback) => {
    if (state.started) {
      disconnect()
      state.started = false
    }

    callback()

    if (!state.started) {
      observe()
      state.started = true
    }
  }

  return { start, stop, pause, refresh: () => refresh(state) }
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
 * @property {string} prefix - The prefix for child elements
 * @property {() => void} callback - Callback to execute when children change
 */

/** @type {Set<ChildrenWatcher>} */
const childrenWatchers = new Set()

/** @type {WeakMap<HTMLElement, (() => void)[]>} */
const childrenCleanup = new WeakMap()

/**
 * Registers a watcher for children changes on an element
 * @param {HTMLElement} element - The element to watch
 * @param {string} prefix - The prefix for child elements
 * @param {() => void} callback - Callback to execute when children change
 */
export const registerChildrenWatcher = (element, prefix, callback) => {
  const watcher = { element, prefix, callback }
  childrenWatchers.add(watcher)

  const cleanup = () => {
    childrenWatchers.delete(watcher)
  }

  const cleanups = childrenCleanup.get(element) || []
  childrenCleanup.set(element, [...cleanups, cleanup])
}

/**
 * Update additions before mount and defer removal-only updates until teardown finishes.
 * @param {HTMLElement[]} elements - Elements that may have changed
 * @param {ChildrenBatch} batch - Current delivery
 * @param {'addition' | 'removal'} change - Kind of child list change
 */
const updateChildrenWatchers = (elements, batch, change) => {
  const removal = change === 'removal'
  const watchers = removal ? batch.pending : batch.notified
  elements.forEach(element => {
    childrenWatchers.forEach(watcher => {
      if (watchers.has(watcher)) return
      const root = watcher.element
      if (root !== element) {
        if (!root.isConnected || !root.contains(element)) return
        // A boundary changed in this batch cannot establish prior ownership.
        const boundary = `use-${watcher.prefix}`
        for (let node = element; node !== root; node = node.parentElement) {
          if (!node.hasAttribute(boundary)) continue
          if (removal && batch.scopeChanges.some(record =>
            record.target === node && record.attributeName === boundary)) continue
          return
        }
      }
      watchers.add(watcher)
      if (!removal) notifyChildrenWatcher(watcher)
    })
  })
}

/** @param {ChildrenWatcher} watcher */
const notifyChildrenWatcher = watcher => {
  if (!childrenWatchers.has(watcher)) return
  tryCatch({
    fn: watcher.callback,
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
  const delegate = createHookTMLDelegate()
  const elementObserver = createElementObserver(document.documentElement, delegate)

  const start = () => {
    elementObserver.start()
    logger.log('DOM observation started')
  }

  const stop = () => {
    elementObserver.stop()
    logger.log('DOM Observer stopped')
  }

  return { start, stop }
} 
