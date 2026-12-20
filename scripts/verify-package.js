import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'

import { contract, checkCoverage } from './api-contract.js'
import { behaviors } from '../contracts/behaviors.js'

const names = Object.keys(contract).sort()
checkCoverage(contract, behaviors)

async function checkBehaviors(api, window, label) {
  const { document } = window
  const errors = []
  const original = console.error
  const onError = event => errors.push(event.error ?? event.message)
  window.addEventListener('error', onError)
  console.error = (...args) => errors.push(args)
  try {
    for (const [name, check] of Object.entries(behaviors)) {
      const el = document.createElement('div')
      document.body.append(el)
      try {
        await check(api, el)
        assert.deepEqual(errors, [])
      } catch (cause) {
        throw new Error(`${label} contract failed for ${name}`, { cause })
      } finally {
        el.remove()
      }
    }
    console.log(`${label}: ${names.length} behavioral contracts passed`)
  } finally {
    console.error = original
    window.removeEventListener('error', onError)
  }
}

function checkAPI(api) {
  assert.deepEqual(Object.keys(api).sort(), names)
  for (const name of names) assert.equal(typeof api[name], contract[name].type, name)
}

function checkModule({ default: api, ...named }) {
  checkAPI(api)
  checkAPI(named)
  for (const name of names) assert.equal(api[name], named[name], name)
}

const temp = mkdtempSync(join(tmpdir(), 'hooktml-'))
const pkg = join(temp, 'node_modules', 'hooktml')
const read = file => readFileSync(join(pkg, file), 'utf8')

function example(file, registration) {
  const blocks = [...read(file).matchAll(/```js\n([\s\S]*?)\n```/g)]
  const block = blocks.find(([, code]) => code.includes(registration))
  assert.ok(block, `Missing ${registration} example in ${file}`)
  return block[1]
}

try {
  const [archive] = JSON.parse(execFileSync('npm', [
    'pack', '--json', '--ignore-scripts', '--pack-destination', temp
  ]))
  mkdirSync(pkg, { recursive: true })
  execFileSync('tar', ['-xzf', join(temp, archive.filename), '-C', pkg, '--strip-components=1'])

  const manifest = JSON.parse(read('package.json'))
  for (const key of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.deepEqual(Object.keys(manifest[key] ?? {}), [], key)
  }
  assert.equal(manifest.exports['.'].node, './index.js')
  assert.equal(manifest.exports['.'].browser, './index.browser.js')
  const bundle = read('dist/hooktml.min.js')
  const bytes = gzipSync(bundle, { level: 9 }).length
  console.log(`Global bundle gzip: ${bytes} / 8704 bytes`)
  assert.ok(bytes <= 8.5 * 1024, 'Global bundle exceeds 8.5 KiB gzip')

  // Resolve from an isolated consumer so missing package files fail the test.
  const consumer = join(temp, 'consumer.mjs')
  writeFileSync(consumer, "export * from 'hooktml'; export { default } from 'hooktml'")
  const node = await import(pathToFileURL(consumer))
  checkModule(node)

  // Import first without a DOM. Install only the globals needed for the Node runtime.
  const nodeDom = new JSDOM()
  const globals = ['window', 'document', 'Node', 'HTMLElement', 'HTMLStyleElement', 'MutationObserver']
  try {
    for (const key of globals) globalThis[key] = nodeDom.window[key]
    await checkBehaviors(node, nodeDom.window, 'Node')
  } finally {
    for (const key of globals) delete globalThis[key]
    nodeDom.window.close()
  }

  const dom = new JSDOM('', {
    runScripts: 'outside-only'
  })
  const { window } = dom
  const errors = []
  window.addEventListener('error', event => errors.push(event.error ?? event.message))
  window.console.error = (...args) => errors.push(args)
  window.eval(bundle)
  checkAPI(window.HookTML)
  assert.equal(window.HookTML.signal(42).value, 42)
  await checkBehaviors(window.HookTML, window, 'Global')

  // Bundle the actual published snippets through the browser export condition.
  writeFileSync(join(temp, 'counter.js'), example('README.md', 'registerHook(useCount)'))
  writeFileSync(join(temp, 'copy.js'), example('skills/hooktml/SKILL.md', 'registerHook(useCopyToClipboard)'))
  const browser = buildSync({
    stdin: {
      contents: "import './counter.js'; import './copy.js'; export * from 'hooktml'; export { default } from 'hooktml'",
      resolveDir: temp
    },
    bundle: true, platform: 'browser', globalName: 'consumer', write: false
  })
  window.eval(browser.outputFiles[0].text)
  checkModule(window.consumer)
  await checkBehaviors(window.consumer, window, 'Browser')
  window.document.body.innerHTML = '<button use-count></button><code use-copy-to-clipboard="secret-text"></code>'
  const writes = []
  window.navigator.clipboard = { writeText: text => writes.push(text) }
  const runtime = window.consumer.start()
  const counter = window.document.querySelector('button')
  const copy = window.document.querySelector('code')
  assert.equal(counter.textContent, '0')
  runtime.scan()
  counter.click()
  copy.click()
  assert.equal(counter.textContent, '1')
  assert.deepEqual(writes, ['secret-text'])
  copy.remove()
  await Promise.resolve()
  copy.click()
  assert.deepEqual(writes, ['secret-text'])
  runtime.stop()
  window.close()
  assert.deepEqual(errors, [])
  console.log('Packed Node, browser, global and documentation checks passed')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
