import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { assertCompanionOnboarding } from '../scripts/lib/companion-onboarding.mjs'

const html = readFileSync(new URL('../companion.html', import.meta.url), 'utf8')
const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const check = (page, commands = scripts) => assertCompanionOnboarding(page, commands)

test('current same-computer setup is supported; a comment does not advertise a menu', () => {
  check(html)
  check(html.replace('<h2>', '<!-- TODO: 添加移动设备 --><h2>'))
})

test('rejects a panel or command that exists only in an HTML comment', () => {
  assert.throws(() => check(html.replace(/<section id="pairing-panel"[\s\S]*?<\/section>/u,
    (panel) => `<!--${panel}-->`)), /unpaired onboarding panel/)
  for (const name of ['dev', 'relay:dev', 'companion:demo']) {
    const code = `<code>pnpm ${name}</code>`
    assert.throws(() => check(html.replace(code, `<!--${code}-->`)), /entry point/)
  }
})

test('rejects the obsolete desktop route and unusable script declarations', () => {
  assert.throws(() => check(html.replace('<h2>', '<h2>添加移动设备')), /absent desktop pairing menu/)
  for (const value of [undefined, null, {}, [], '  ']) {
    assert.throws(() => check(html, { ...scripts, 'relay:dev': value }), /entry point/)
  }
})
