import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertOnboardingCopy } from '../scripts/lib/onboarding-copy.mjs'

const formatted = `{
  onboardingTitle: "添加一个 API Key 开始使用",
  onboardingSave: "保存并继续",
}`
const compact = '{onboardingTitle:`添加一个 API Key 开始使用`,onboardingSave:`保存并继续`}'

test('recognizes the formatted pinned client', () => {
  assertOnboardingCopy(formatted)
})

test('recognizes the minified candidate client without evaluating it', () => {
  assertOnboardingCopy(compact)
})

test('accepts quoted keys, reversed order and CRLF', () => {
  assertOnboardingCopy('{"onboardingSave": "保存并继续",\r\n "onboardingTitle": "添加一个 API Key 开始使用"}')
})

for (const [reason, client, error] of [
  ['renamed key', compact.replace('onboardingTitle', 'onboardingTitleExtra'), /onboardingTitle/],
  ['wrong title', compact.replace('添加一个 API Key 开始使用', '保存并继续'), /onboardingTitle/],
  ['changed button', compact.replace('保存并继续', '保存'), /onboardingSave/],
  ['computed button', compact.replace('`保存并继续`', '`保存并继续` + suffix'), /onboardingSave/],
  ['mismatched quotes', compact.replace('保存并继续`', '保存并继续"'), /onboardingSave/],
]) {
  test(`rejects invalid onboarding copy: ${reason}`, () => {
    assert.throws(() => assertOnboardingCopy(client), error)
  })
}
