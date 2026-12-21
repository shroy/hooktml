import assert from 'node:assert/strict'

// Each check gets a fresh element. Assert outside callbacks caught by HookTML.
export const behaviors = {
  async start(api, el) {
    api.registerHook(function useStartup(target) {
      target.textContent = 'ready'
      return () => {}
    })
    el.setAttribute('use-startup', '')
    const runtime = await api.start()
    try {
      assert.equal(el.textContent, 'ready')
      assert.equal(runtime.scan, api.scan)
    } finally {
      runtime.stop()
    }
  },

  scan(api, el) {
    api.registerComponent(function ScanProbe(target) { target.textContent = 'scanned' })
    el.className = 'ScanProbe'
    const results = api.scan()
    assert.equal(results[0].element, el)
    assert.equal(el.textContent, 'scanned')
    assert.equal(api.scan().length, 0)
  },

  getConfig(api) {
    const config = api.getConfig()
    assert.equal(config.attributePrefix, '')
    config.attributePrefix = 'changed'
    assert.equal(api.getConfig().attributePrefix, '')
  },

  registerComponent(api, el) {
    function Widget(target) { target.textContent = 'widget' }
    assert.equal(api.registerComponent(Widget), true)
    assert.equal(api.registerComponent(Widget), false)
    el.className = 'Widget'
    api.scan()
    assert.equal(el.textContent, 'widget')
  },

  registerHook(api, el) {
    function useLabel(target, props) { target.textContent = props.value }
    assert.equal(api.registerHook(useLabel), true)
    el.setAttribute('use-label', 'example')
    api.scan()
    assert.equal(el.textContent, 'example')
  },

  registerChainableHook(api, el) {
    api.registerChainableHook(function useMark(target, text) { target.textContent = text })
    const chain = api.with(el)
    assert.equal(chain.useMark('marked'), chain)
    assert.equal(el.textContent, 'marked')
  },

  signal(api) {
    const value = api.signal(1)
    assert.equal(value.value, 1)
    const changes = []
    const unsubscribe = value.subscribe(next => changes.push(next))
    value.value = 2
    unsubscribe()
    value.value = 3
    assert.equal(value.value, 3)
    assert.deepEqual(changes, [2])
  },

  computed(api) {
    const count = api.signal(2)
    const double = api.computed(() => count.value * 2)
    assert.equal(double.value, 4)
    count.value = 3
    assert.equal(double.value, 6)
  },

  useEffect(api, el) {
    const value = api.signal(1)
    const calls = []
    api.registerHook(function useWatch() {
      api.useEffect(() => {
        calls.push(value.value)
        return () => calls.push('cleanup')
      }, [value])
    })
    el.setAttribute('use-watch', '')
    api.scan()
    value.value = 2
    assert.deepEqual(calls, [1, 'cleanup', 2])
  },

  useChildren(api, el) {
    el.innerHTML = '<button demo-item></button><button demo-item></button>'
    const { item, items } = api.useChildren(el, 'demo')
    assert.equal(item, el.firstElementChild)
    assert.equal(items.length, 2)
    assert.equal(items[1], el.lastElementChild)
  },

  useEvents(api, el) {
    const calls = []
    const dispose = api.useEvents(el, { click: (event, index) => calls.push([event.type, index]) })
    el.click()
    dispose()
    el.click()
    assert.deepEqual(calls, [['click', 0]])
  },

  useClasses(api, el) {
    const dispose = api.useClasses(el, { active: true })
    assert.ok(el.classList.contains('active'))
    dispose()
    assert.ok(!el.classList.contains('active'))
  },

  useAttributes(api, el) {
    const dispose = api.useAttributes(el, { 'aria-label': 'Example' })
    assert.equal(el.getAttribute('aria-label'), 'Example')
    dispose()
    assert.ok(!el.hasAttribute('aria-label'))
  },

  useStyles(api, el) {
    const dispose = api.useStyles(el, { opacity: '0.5' })
    assert.equal(el.style.opacity, '0.5')
    dispose()
    assert.equal(el.style.opacity, '')
  },

  useText(api, el) {
    const count = api.signal(1)
    api.registerHook(function useMessage(target) {
      api.useText(target, () => String(count.value), [count])
    })
    el.setAttribute('use-message', '')
    api.scan()
    assert.equal(el.textContent, '1')
    count.value = 2
    assert.equal(el.textContent, '2')
  },

  with(api, el) {
    const chain = api.with(el)
    assert.equal(chain.useClasses({ ready: true }).useAttributes({ title: 'ok' }), chain)
    assert.ok(el.classList.contains('ready'))
    assert.equal(el.title, 'ok')
  }
}
