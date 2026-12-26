import { getRegisteredHooks, getRegisteredHook } from './hookRegistry.js'
import { camelToKebab, kebabToCamel } from '../utils/strings.js'
import { isHTMLElement, isNotNil, isFunction, isEmptyArray } from '../utils/type-guards.js'
import { tryCatch } from '../utils/try-catch.js'
import { extractHookProps } from '../utils/props.js'
import { lifecycleManager } from './initialization.js'
import { getCurrentContext, runCleanup, withHookContext } from './hookContext.js'
import { logger } from '../utils/logger.js'
import { getConfig } from './config.js'
import { storeHookInstance } from './hookInstanceRegistry.js'

// Only an explicit scan outside setup can retry failed hooks on this mount.
let scanId = 0

export const beginDirectiveScan = () => {
  if (!getCurrentContext()) return ++scanId
}

/**
 * Creates a combined selector for all registered hooks
 * @param {string[]} hookNames - Array of hook names in camelCase
 * @param {string|undefined} prefix - Attribute prefix to use
 * @returns {string} A single CSS selector for all hooks
 */
const createHookSelector = (hookNames, prefix = '') => {
  if (!hookNames.length) return ''

  // Convert camelCase hook names to kebab-case attributes with prefix
  const attributeNames = hookNames.map(name => `[${prefix}${camelToKebab(name)}]`)

  // Join with commas to create a single selector
  return attributeNames.join(', ')
}

/**
 * Extracts hook names from element attributes
 * @param {HTMLElement} element - DOM element to extract hook names from
 * @param {string|undefined} prefix - Attribute prefix to use
 * @param {string} [attributeName] - Limit observation to the added attribute
 * @returns {Array<{name: string, value: string, originalName: string}>} Array of attribute info
 */
const getHookAttributesFromElement = (element, prefix = '', attributeName) => {
  const attributes = attributeName ? [element.getAttributeNode(attributeName)] : Array.from(element.attributes)
  const usePrefix = `${prefix}use-`

  return attributes
    .filter(attr => attr?.name.startsWith(usePrefix))
    .map(attr => ({
      name: attr.name.substring(prefix.length), // Remove prefix for processing
      originalName: attr.name, // Keep original for logging
      value: attr.value
    }))
}

/**
 * Processes the hooks on an element or a single newly added directive
 * @param {HTMLElement} element - The DOM element to process
 * @param {string} [attributeName] - Newly added directive attribute
 * @param {number} [retryId] - Only supplied for an explicit top-level scan
 */
export const processElementHooks = (element, attributeName, retryId) => {
  const { formattedPrefix } = getConfig()
  const hookAttributes = getHookAttributesFromElement(element, formattedPrefix, attributeName)

  logger.log(`Processing element with ${hookAttributes.length} hook(s):`, element)

  // For each hook attribute, find and call the corresponding function
  hookAttributes.forEach(({ name, originalName, value }) => {
    // Properly capitalize the hook name (e.g., "teardown" -> "useTeardown")
    // Must use exact case to match registered hook
    const hookName = kebabToCamel(name)
    const { stateManager } = lifecycleManager
    if (stateManager.isDirectiveInitialized(element, hookName) ||
        stateManager.shouldSkipFailedDirective(element, hookName, retryId)) return

    logger.log(`Looking for hook "${hookName}" from attribute "${originalName}"`)

    const hookFn = getRegisteredHook(hookName)

    if (isNotNil(hookFn) && isFunction(hookFn)) {
      logger.log(`Found hook "${hookName}" for element:`, element)

      // Extract all props for this hook (including main value and additional props)
      const props = extractHookProps(element, hookName, value)

      if (isNotNil(value)) {
        logger.log(`Passing props to hook "${hookName}":`, props)
      }

      const result = tryCatch({
        fn: () => withHookContext(element, () => {
          // Guard synchronous reentry before setup, including hooks returning nothing.
          stateManager.markDirectiveInitialized(element, hookName)
          try {
            const instance = hookFn(element, props)
            storeHookInstance(element, hookName, instance)
            return instance
          } catch (error) {
            stateManager.markDirectiveFailed(element, hookName, scanId)
            // The element's full cleanup set also contains sibling bindings.
            getCurrentContext().eventDisposers?.forEach(runCleanup)
            throw error
          }
        }),
        onError: (error) => {
          logger.error(`Error applying hook "${hookName}":`, error)
        }
      })

      if (isFunction(result)) {
        lifecycleManager.registerDirective(element, result, hookName)
      }
    } else if (!attributeName) {
      logger.warn(`Unknown hook "${hookName}" requested on element:`, element)
    }
  })
}

/**
 * Scans the DOM for elements with use-* attributes and applies registered hooks
 * @param {number} [retryId] - Explicit scan allowed to retry earlier failures
 * @returns {number} The number of processed elements
 */
export const scanDirectives = (retryId) => {
  const hooks = getRegisteredHooks()
  const hookNames = Array.from(hooks.keys())
  const { formattedPrefix } = getConfig()

  if (isEmptyArray(hookNames)) {
    logger.log('No hooks registered yet')
    return 0
  }

  // Create a combined selector for all hooks
  const selector = createHookSelector(hookNames, formattedPrefix)

  logger.log(`Scanning DOM for hook directives with selector: "${selector}"`)

  // Find all elements with use-* attributes and ensure they are HTMLElements
  /** @type {HTMLElement[]} */
  const elements = Array.from(document.querySelectorAll(selector))
    .filter(isHTMLElement)

  logger.log(`Found ${elements.length} element(s) with hook directives`)

  elements.forEach(element => processElementHooks(element, undefined, retryId))

  return elements.length
} 
