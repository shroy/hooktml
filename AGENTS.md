# HookTML — Agent Reference

HookTML is a JavaScript library for adding interactive behavior to HTML without a virtual DOM, templating engine, or rendering system. It looks superficially like React (hooks, signals, `useEffect`) but operates on a fundamentally different model.

## Mental Model

- **HTML is the source of truth.** You never generate markup from JS. You enhance existing HTML with behaviors.
- **Hooks are the primary abstraction.** Default to hooks — keep them generalized and reusable. Only reach for a component when you need coordinated behavior across multiple elements or are grouping several hooks. This is the opposite of React, where components come first.
- **Components and hooks attach to existing elements.** Signals update effects without rerendering. The observer discovers inserted elements and runs teardown on removal. Each named directive initializes once per element per mount, even when it returns nothing. Return a disposer for resources you manage yourself.
- **Signals update the DOM directly** via effects — there is no diffing or reconciliation.

## Critical Differences from React

| React | HookTML |
|-------|---------|
| JSX generates DOM | HTML already exists; JS enhances it |
| `useState` triggers re-render | `signal()` triggers subscribed effects only |
| Hooks run every render | Hooks attach during initialization |
| Components are functions that return JSX | Components are functions that receive `(el, props)` and mutate the DOM |
| Children via JSX nesting | Children via prefixed attributes (`dialog-close`, `tabs-panel`) |
| `useEffect` cleanup on every dep change | `useEffect` runs when signal deps change. Cleanup runs before reruns and at teardown |

## How Components Bind

Components bind to DOM elements in one of two ways:

```html
<!-- By class name (preferred) -->
<section class="Counter">...</section>

<!-- By attribute -->
<section use-component="Counter">...</section>
```

The component function is `(el, props) => cleanup | { cleanup, context }`.

## How Children Work

Child elements are identified by prefixed attributes, not by nesting or selectors:

```html
<section class="Dialog">
  <header dialog-header>Title</header>
  <button dialog-close>×</button>
</section>
```

In JS: `const { header, close } = props.children;`

Both singular and plural keys are always available:
- `props.children.close` → first matching element
- `props.children.closes` → array of all matching elements

## How Hooks Bind

Hooks attach via `use-*` attributes on any element:

```html
<button use-tooltip="Save your work" tooltip-placement="top">Save</button>
```

The hook function is `(el, props) => cleanup?` where props are derived from attributes:
```js
// props = { value: "Save your work", placement: "top" }
```

Hook name maps to function name: `use-focus-ring` → `useFocusRing`.

## Signals (Not useState)

```js
const count = signal(0);

// Read
count.value;

// Write — directly triggers subscribed effects
count.value = 5;

// Derived/computed
const double = computed(() => count.value * 2);
```

Signals are NOT component-scoped. They are standalone reactive primitives that can be created anywhere.

**Important:** `useEffect` only works inside a hook or component context (during initialization). It will warn and no-op if called at module scope. Signals themselves (`signal()`, `computed()`) can be created anywhere.

## Utility Hooks

`useClasses`, `useAttributes`, `useStyles` and `useEvents` accept arrays. `useText` and `useChildren` each require one HTMLElement.

```js
useText(el, () => `Count: ${count.value}`, [count]);
useClasses(el, { active: isActive });
useAttributes(el, { 'aria-expanded': isOpen });
useStyles(el, { opacity: level });
useEvents(el, { click: handler });
useChildren(el, "prefix");
```

When passed an array, value functions receive `(element, index)`. Event handlers receive `(event, index)`. During hook or component initialization, `useEvents` registers cleanup automatically. Use the returned disposer for early cleanup or outside a hook or component.

## Chainable API

```js
import { with as withEl } from 'hooktml';

withEl(el)
  .useEvents({ click: handler })
  .useClasses({ active: isActive })
  .useAttributes({ 'aria-expanded': isOpen });
```

## Registration

```js
import { start, registerComponent, registerHook } from 'hooktml';

registerComponent(MyComponent);  // name derived from function name
registerHook(useMyHook);         // name derived from function name
start();
```

## Common Mistakes

1. **Writing JSX or returning markup.** HookTML components never return HTML. They receive an existing DOM element and attach behavior to it.

2. **Expecting re-renders.** Signal changes only trigger subscribed `useEffect` callbacks and utility hooks with that signal in their deps. The component function itself never re-runs.

3. **Using `useState`.** There is no `useState`. Use `signal()` for reactive state.

4. **Querying children with selectors.** Use `props.children` (in components) or `useChildren(el, prefix)` (in hooks). Children are identified by prefixed attributes, not CSS selectors.

5. **Confusing effect and hook lifetimes.** An effect’s cleanup runs before the next effect setup and at teardown. A hook or component’s returned cleanup runs at teardown.

6. **Forgetting to register.** Components and hooks must be registered before `start()` is called (or before the element appears in the DOM if using the mutation observer).

## File Structure

```
hooktml/
├── src/core/       — runtime, observer, signals, registry
├── src/hooks/      — useEvents, useClasses, useAttributes, useStyles, useText, useChildren
├── src/utils/      — helpers (props parsing, string utils, type guards)
├── index.js        — Node entry (ESM)
├── index.browser.js — Browser entry (ESM)
├── index.global.js  — Global/IIFE entry (for script tags)
```

## Public Exports

<!-- Generated by yarn api:docs -->
- **Runtime** — `start(options?)`, `scan()`, `getConfig()`
- **Registration** — `registerComponent(component)`, `registerHook(hook)`, `registerChainableHook(hook)`
- **Reactivity** — `signal(initialValue)`, `computed(compute)`, `useEffect(setup, dependencies)`
- **DOM** — `useChildren(element, prefix, config?)`, `useEvents(targets, events, dependencies?)`, `useClasses(elements, classes, dependencies?)`, `useAttributes(elements, attributes, dependencies?)`, `useStyles(elements, styles, dependencies?)`, `useText(element, text, dependencies?)`
- **Chaining** — `with(element)`

## Maintaining HookTML

- Keep the diff focused. Cite an existing contract or a reproducible case for each behavior change. Add a failing regression test first and keep assertions outside runtime callbacks.
- For approved public API changes, update `contracts/public-api.json` and add a matching check in `contracts/behaviors.js` that fails for a no-op. Run `yarn api:docs` to regenerate the reference above. Review `yarn api:diff` against `origin/main` and explain changes in the pull request.
- Update the README, examples and affected skills together. Verify examples against the packaged API.
- Use Node from `.nvmrc`, run `yarn install --frozen-lockfile` and `yarn verify`, and report results. Keep runtime dependencies at zero and the minified global at or below 8.5 KiB gzip.
- Get explicit maintainer approval before changing public APIs or lifecycle semantics, adding dependencies or abstractions, raising budgets, weakening checks or releasing. Leave merges to the maintainer. A version bump on main can publish to npm.

## Maintenance and releases

- Run `node scripts/release-policy.mjs origin/main HEAD` on committed changes with an up-to-date base and release tags. CI checks the proposed merge tree and cumulative drift since the tagged release. Unknown paths fail closed.
- Maintenance allows only the listed tests, verification files, exact verification commands and Markdown guidance. Documentation reaches npm in the next release. CI compares the packed runtime to npm and checks the release tag against npm’s recorded commit.
- For an approved release, use a higher stable version and a new `## [x.y.z] - YYYY-MM-DD` changelog section with release notes. Never bump solely to satisfy CI. Review policy and workflow edits explicitly.
