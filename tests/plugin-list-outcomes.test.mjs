import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { setImmediate as settle } from 'node:timers/promises'
import test from 'node:test'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    const stubs = {
      '@tauri-apps/api/core': 'export const invoke=(...args)=>globalThis.pluginInvoke(...args)',
      '@tauri-apps/plugin-dialog': 'export const open=()=>null',
      './plugin-catalog.json': 'export default {entries:[], desktopVersion:"fixture"}',
      './plugins.css': '',
    }
    if (Object.hasOwn(stubs, specifier)) return { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true }
    if (['./plugin-review', './plugin-source', './plugin-catalog-search'].includes(specifier)) {
      return next(specifier + '.ts', context)
    }
    return next(specifier, context)
  },
})
test.after(() => hooks.deregister())

let page = 0
for (const [name, result, expected] of [
  ['successful removal', { success: true }, '完成'],
  ['rolled back removal', { rolledBack: true }, '失败 · 已恢复 · 退出码 1'],
  ['unrecoverable profile', { profileUnrecoverable: true }, '失败 · Profile 无法恢复，已停止运行环境 · 退出码 1'],
]) test('list failure preserves ' + name, async (t) => {
  const node = () => ({
    dataset: {}, value: '', children: [], listeners: {},
    querySelectorAll() { return [] },
    addEventListener(event, callback) { this.listeners[event] = callback },
    append(...nodes) { this.children.push(...nodes) },
    replaceChildren(...nodes) { this.children = nodes },
  })
  const elements = new Map()
  function lookup(selector) {
    if (!elements.has(selector)) elements.set(selector, node())
    return elements.get(selector)
  }
  globalThis.document = { querySelector: lookup, createElement: node, addEventListener() {} }
  globalThis.window = { addEventListener() {}, confirm: () => true }
  let reads = 0
  globalThis.pluginInvoke = async (command, args) => {
    if (command === 'list_plugins') {
      if (++reads === 1) return [{ name: 'demo', requested: 'demo', version: '1.0' }]
      throw new Error('list temporarily unavailable')
    }
    assert.equal(command, 'run_plugin_command')
    assert.equal(args.request.action, 'remove')
    return { exitCode: result.success ? 0 : 1, stdout: 'command details', stderr: '', ...result }
  }
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
    delete globalThis.pluginInvoke
  })
  await import('../src/plugins.ts?status=' + ++page)
  await settle()
  const actions = lookup('#plugin-list').children[0].children[1]
  actions.children.find(button => button.textContent === '卸载').listeners.click()
  await settle()
  assert.equal(reads, 2)
  assert.equal(lookup('#operation-title').textContent, '卸载 demo')
  assert.equal(lookup('#operation-state').textContent, expected)
  assert.equal(lookup('#operation-output').textContent, 'command details')
  assert.match(lookup('#plugin-count').textContent, /list temporarily unavailable/)
  assert.deepEqual(lookup('#plugin-list').children, [])
})
