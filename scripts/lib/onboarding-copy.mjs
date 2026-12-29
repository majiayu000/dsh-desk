import { assertContract as assert } from './contract.mjs'

export function assertOnboardingCopy(client) {
  // Formatted and minified bundles can spell the same Chinese label literally or
  // with Unicode escapes. Only accept each expected character's own spelling;
  // do not decode or execute the upstream JavaScript.
  for (const [key, label] of [
    ['onboardingTitle', '添加一个 API Key 开始使用'],
    ['onboardingSave', '保存并继续'],
  ]) {
    const value = Array.from(label, (character) => {
      const hex = character.charCodeAt(0).toString(16).padStart(4, '0')
        .replace(/[a-f]/g, (digit) => `[${digit}${digit.toUpperCase()}]`)
      return String.raw`(?:${RegExp.escape(character)}|\\u${hex})`
    }).join('')
    const pattern = new RegExp(String.raw`[,{]\s*(["']?)${key}\1\s*:\s*(["'\x60])${value}\2\s*[,}]`, 'u')
    assert(pattern.test(client), `official onboarding client is missing the expected Chinese ${key}`)
  }
}
