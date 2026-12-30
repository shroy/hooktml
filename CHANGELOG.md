# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.7.7] - 2026-12-29

### Fixed

- Computed signals restore dependency tracking after an error. Direct reads rethrow the original error. Scheduled failures are logged without notifying subscribers or raising an uncaught exception in the host. After a failure, read `.value` again to retry. A successful read restores normal notifications on subsequent changes ([#15](https://github.com/shroy/hooktml/issues/15)).
- The existing recursion check still applies. Dynamic dependencies that form a cycle through cached values can still cause a notification loop.

### Changed

- Simplified dependency tracking for computed signals to reduce the size of the browser bundle.

## [0.7.6] - 2026-12-27

### Fixed

- Components mounted by `scan()` and removed before the observer processes their insertion now release their listeners and run any returned cleanup. Reinserting the element mounts the component once ([#74](https://github.com/shroy/hooktml/issues/74)).

## [0.7.5] - 2026-12-27

### Fixed

- Repeated `start()` calls apply options and rescan the DOM without creating duplicate observers. Calling `stop()` now stops all observation for that session, and old handles cannot stop a later restart ([#26](https://github.com/shroy/hooktml/issues/26)).

## [0.7.4] - 2026-12-26

### Fixed

- Reactive `useChildren` watchers now stop updating when their owning hook or component is torn down, even if the watched element stays mounted. Abandoned roots can be collected when observation stops or misses a removal ([#28](https://github.com/shroy/hooktml/issues/28)).

## [0.7.3] - 2026-12-25

### Fixed

- Each directive now initializes once per element per mount, even when it returns nothing or calls `scan()` during setup. A component or sibling hook with a cleanup no longer blocks other directives, including ones added later ([#23](https://github.com/shroy/hooktml/issues/23)).

## [0.7.2] - 2026-12-23

### Fixed

- `useEvents` now removes local and external listeners and releases subscriptions when the owning hook or component unmounts. Calling the returned disposer repeatedly is safe, and queued setup and signal updates cannot restore disposed listeners ([#69](https://github.com/shroy/hooktml/issues/69)).

## [0.7.1] - 2026-12-20

### Fixed

- Reactive `useChildren` signals now reflect removed and moved children. Additions and moves keep their existing per-record notifications before hooks initialize. A former parent receives a follow-up update only for changed child signals ([#21](https://github.com/shroy/hooktml/issues/21)).

## [0.7.0] - 2026-08-28

### Fixed

- **`useEvents`**: Handlers passed as signals never fired — the signal object was attached instead of its unwrapped function value
- **`useEvents`**: With multiple elements, cleanup and reactive re-runs only detached the last element's listener, leaking the rest and double-firing handlers after signal changes
- **`extractChildren`**: A nested same-named component halted the entire child scan, silently dropping children that appeared later in document order — now only the nested component's subtree is excluded
- **Node ESM entry**: `src/hooks/useText.js` used extensionless imports, breaking `import 'hooktml'` for non-bundler Node consumers
- **README**: Component context is accessed via `el.component`, not `el.component.context`

### Changed

- **`extractChildren` / `props.children`**: Both singular and plural keys are now always created, matching `useChildren` and the documented behavior (previously the plural key only existed with two or more matches)

## [0.6.3] - 2026-06-20

### Fixed

- **CI workflows**: Use `yarn install --frozen-lockfile` instead of `npm ci` (repo uses yarn.lock, not package-lock.json)
- **CI workflows**: Upgrade Node.js from 20 to 22 to resolve deprecation warnings
- **Publish workflow**: Added `workflow_dispatch` trigger for manual runs from the GitHub Actions UI

## [0.6.1] - 2026-06-12

### Added

- **Agent-facing documentation (`AGENTS.md`)**: Comprehensive reference for AI agents working in consumer projects that use HookTML — covers mental model, React-vs-HookTML differences, API surface, and common mistakes
- **Consumer skill (`skills/hooktml/SKILL.md`)**: Claude Code skill consumers can copy into their projects for accurate HookTML code generation
- **Stimulus migration skill (`skills/hooktml-migrate-stimulus/SKILL.md`)**: Step-by-step guide for agents converting Stimulus controllers to HookTML hooks/components

### Fixed

- **Chainable API docs**: Removed nonexistent `.cleanup()` method from README examples — the chain returns itself from every method; individual hooks handle cleanup automatically

## [0.6.0] - 2025-10-04

### Added

- **Selective Reactivity for `useChildren`**: Added optional configuration parameter to make specific child properties reactive
  - New third parameter `config = {}` with `signals: string[]` property
  - Properties listed in `signals` array become reactive signals accessible via `.value`
  - Both singular and plural forms become reactive when specified (e.g., `'button'` makes both `button` and `buttons` reactive)
  - Zero performance overhead when no signals requested - no DOM watching enabled
  - Maintains full backward compatibility - existing usage unchanged
  - Automatic cleanup when elements are removed from DOM

### Enhanced

- **DOM Observer System**: Extended to support children watching for reactive `useChildren`
  - Added `registerChildrenWatcher()` function for DOM mutation tracking
  - Efficient batched updates when children elements change
  - Proper cleanup of watchers when parent elements removed

### Technical

- Added comprehensive test coverage for reactive behavior
- All existing tests continue to pass ensuring backward compatibility
- Extended observer system with children mutation tracking

## [0.5.3] - 2025-09-21

### Fixed

- **Multi-word Component Names**: Fixed children prop extraction to use kebab-case for multi-word component names
  - Components like `SearchForm` now correctly expect `search-form-input` instead of `searchform-input`
  - Children attributes now properly convert PascalCase component names to kebab-case
  - Maintains backward compatibility with single-word component names

## [0.5.2] - 2025-09-14

### Fixed

- **DOM Observer Root**: Fixed DOM observer to attach to `document.documentElement` instead of `document.body`
  - Resolves compatibility issues with libraries like Turbo that replace the body element on page navigation
  - Ensures HookTML components and hooks remain active after body replacement operations
  - Maintains full functionality during SPA-style page transitions

## [0.5.1] - 2025-08-26

### Fixed

- **Multiple Hook Props**: Implemented missing functionality for passing multiple props to hooks
  - Hooks now correctly receive additional props beyond the main `use-*` attribute value
  - Example: `<button use-tooltip="text" tooltip-placement="top" tooltip-color="blue">` now works as documented
  - Added `extractHookProps` function that reuses existing prop extraction logic for DRY implementation
  - Fixed broken examples like `counter-initial="0"` in simple-counter.html
  - Maintains backward compatibility - existing hooks continue to work unchanged

### Technical

- Reused existing `extractProps` infrastructure to keep codebase DRY and consistent
- Added comprehensive test coverage with 6 new unit tests and 1 integration test
- All 316 tests continue to pass

## [0.5.0] - 2025-08-24

### Added

- **`useText` Hook**: New utility hook for declarative text content updates
  - `useText(element, textFunction, deps?)` - Set text content reactively with dependencies
  - Function receives element and returns text to display
  - Supports React-like useEffect behavior - runs on mount and when dependencies change
  - Integrated with chainable `with()` API for fluent composition
  - Comprehensive validation with graceful error handling

### Enhanced

- **Documentation**: Updated README with `useText` examples throughout
  - Replaced manual `textContent` assignments with cleaner `useText` calls
  - Added to API reference and declarative content hooks sections
  - Updated Quick Example and Advanced Patterns sections

### Technical

- Added comprehensive test suite with 17 passing tests
- Exported from main package and utility hooks index
- Follows existing hook patterns for consistency

## [0.4.2] - 2025-08-05

### Fixed

- **Auto-registration**: Fixed bundler auto-registration to properly handle componentPath limitations

  - Bundler environments now gracefully handle static analysis requirements
  - Node.js filesystem auto-registration continues to work with any componentPath
  - Improved debug messaging for environment-specific behavior

- **Default Export Support**: Added default export to enable `import HookTML from 'hooktml'` syntax
  - Default export provides access to all functions as object methods (e.g., `HookTML.start()`)
  - Maintains backward compatibility with named imports (e.g., `import { start } from 'hooktml'`)
  - Supports mixed import patterns for maximum flexibility

## [0.4.0] - 2025-07-24

### Added

- **Array Support for All Hooks**: All utility hooks now support arrays of elements with per-element logic
  - `useClasses(elements, { className: (el, index) => condition })` - Apply classes with element-specific functions
  - `useStyles(elements, { property: (el, index) => value })` - Apply styles with element-specific functions
  - `useAttributes(elements, { attr: (el, index) => value })` - Set attributes with element-specific functions
  - `useEvents(elements, { event: (event, index) => handler })` - Event handlers receive both event and element index
- **Manual Dependencies**: All utility hooks now accept optional deps array for explicit reactivity control
  - `useClasses(elements, classMap, [signal])` - Control when classes update based on signals
  - `useStyles(elements, styleMap, [signal])` - Control when styles update based on signals
  - `useAttributes(elements, attrMap, [signal])` - Control when attributes update based on signals
  - `useEvents(elements, eventMap, [signal])` - Control when event handlers update based on signals

### Enhanced

- **Graceful Nil Handling**: All hooks now handle `null`/`undefined` elements gracefully with warnings instead of throwing errors
- **Memory Optimization**: WeakMap-based per-element tracking for automatic garbage collection
- **API Consistency**: All hooks follow the same patterns for array support and mixed condition types

### Technical

- Added `isHTMLElementArray` type guard for consistent array validation
- Enhanced test coverage with 290 total passing tests
- Improved documentation with array support examples

## [0.3.0] - 2025-07-08

### Added

- **Browser Script Tag Support**: HookTML can now be imported via `<script>` tag for direct HTML usage
  - Global build available at `index.global.js` - exposes `HookTML` global object
  - Browser build available at `index.browser.js` - optimized for browser environments
  - CDN-ready distribution for quick prototyping and development

### Enhanced

- **Multiple Export Formats**: Package now supports Node.js, browser, and global script environments
- **Improved Package Structure**: Clear separation between different build targets

### Technical

- Added `index.global.js` and `index.browser.js` build outputs
- Updated package.json exports for better module resolution
- Enhanced build pipeline for multiple distribution formats
